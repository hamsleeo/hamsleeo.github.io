/* M8-F 端到端：班主任可控本班 / 管理员可控全部（独立端口 8096 + 临时数据）
 * 覆盖：班级授权、高危开关、原因、倒计时、执行前备份、代理轮询、审计隔离、取消命令。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 8096;
const DATA_DIR = path.resolve(__dirname, '../data-power-test');
const SERVER = path.resolve(__dirname, '../../class-screen/local-server/server.js');
const TEACHER_TOKEN = 'power_teacher_token';
const ADMIN_TOKEN = 'power_admin_token';
const AGENT_AUTH = { Authorization: 'Bearer m8e_test_token' };
const TEACHER_AUTH = { Authorization: 'Bearer ' + TEACHER_TOKEN };
const ADMIN_AUTH = { Authorization: 'Bearer ' + ADMIN_TOKEN };

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}
function req(method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const h = Object.assign({}, headers || {});
    if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      let buf = ''; res.on('data', c => buf += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: res.statusCode, json: j, raw: buf }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
// M8-H：高危命令必须两道确认。测试里统一带 confirmed2 + 口令。
function hi(key, cmd, params, auth, extra) {
  const p = Object.assign({ reason: '放学后统一维护' }, params || {});
  const b = Object.assign({ key: key, cmd: cmd, params: p, confirmed: true, confirmed2: true }, extra || {});
  b.params = Object.assign({}, p, { ack2: '确认执行' }, (extra && extra.params) || {});
  return req('POST', '/api/agent/command', b, auth);
}
function seedDb() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const users = [
    { id: 'u_teacher', phone: '13700000001', displayName: '七1班主任', role: 'teacher', blocked: false, salt: '', passwordHash: '' },
    { id: 'u_admin', phone: '13800000002', displayName: '管理员', role: 'admin', blocked: false, salt: '', passwordHash: '' }
  ];
  const classes = ['class1', 'class2', 'class3', 'class4', 'class5', 'class6', 'class7', 'class8']
    .map(k => ({ board_key: k, class_name: k }));
  const db = {
    users, classes, boards: {}, blocklist: [], opsAudit: [],
    assignments: [{ userId: 'u_teacher', boardKey: 'class1' }],
    sessions: {
      [TEACHER_TOKEN]: { userId: 'u_teacher', expires: Date.now() + 86400000 },
      [ADMIN_TOKEN]: { userId: 'u_admin', expires: Date.now() + 86400000 }
    },
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(DATA_DIR, 'db.json'), JSON.stringify(db, null, 2), 'utf8');
}
async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await req('GET', '/api/health'); if (r.status === 200) return true; } catch (e) {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return false;
}

(async () => {
  console.log('=== M8-F 班主任本班 / 管理员全部 端到端 ===');
  seedDb();
  const child = spawn(process.execPath, [SERVER], {
    env: Object.assign({}, process.env, {
      PORT: String(PORT), CENTRAL_OPS: '1', CENTRAL_HIGH_RISK: '1',
      AGENT_TOKEN: 'm8e_test_token', CENTRAL_DATA_DIR: DATA_DIR
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  child.stdout.on('data', c => serverLog += c.toString());
  child.stderr.on('data', c => serverLog += c.toString());

  try {
    ok('测试服务启动', await waitHealth(), serverLog.slice(-200));

    // 1) 配置接口：班主任也能读，scope=own
    let r = await req('GET', '/api/ops/highrisk');
    ok('高危配置需登录', r.status === 401);
    r = await req('GET', '/api/ops/highrisk', undefined, TEACHER_AUTH);
    ok('班主任可读高危配置', r.status === 200 && r.json.enabled === true && r.json.scope === 'own', r.raw.slice(0, 120));
    r = await req('GET', '/api/ops/highrisk', undefined, ADMIN_AUTH);
    ok('管理员 scope=all', r.status === 200 && r.json.scope === 'all');

    // 2) 代理列表按班级过滤
    r = await req('POST', '/api/agent/register', { key: 'class1', version: '8.0.2-M8F' }, AGENT_AUTH);
    ok('class1 代理注册', r.status === 200);
    r = await req('POST', '/api/agent/register', { key: 'class2', version: '8.0.2-M8F' }, AGENT_AUTH);
    ok('class2 代理注册', r.status === 200);
    r = await req('GET', '/api/agent/agents', undefined, TEACHER_AUTH);
    ok('班主任只看到本班代理', r.status === 200 && r.json.agents.length === 1 && r.json.agents[0].key === 'class1');
    r = await req('GET', '/api/agent/agents', undefined, ADMIN_AUTH);
    ok('管理员看到全部代理', r.status === 200 && r.json.agents.length === 2);

    // 3) 班级级授权
    r = await hi('class2', 'shutdown', { reason: '越权测试' }, TEACHER_AUTH);
    ok('班主任不能控制他班 403', r.status === 403, r.raw.slice(0, 120));
    r = await hi('class1', 'shutdown', { reason: '' }, TEACHER_AUTH);
    ok('缺操作原因 400', r.status === 400);
    r = await hi('class1', 'shutdown', {}, TEACHER_AUTH, { confirmed: false });
    ok('未二次确认 400', r.status === 400);
    r = await hi('class1', 'shutdown', {}, TEACHER_AUTH, { confirmed2: false });
    ok('缺第二道确认 400', r.status === 400);
    r = await hi('class1', 'shutdown', {}, TEACHER_AUTH, { params: { ack2: '随便写' } });
    ok('第二道口令错误 400', r.status === 400);

    const backupsBefore = fs.existsSync(path.join(DATA_DIR, 'backups'))
      ? fs.readdirSync(path.join(DATA_DIR, 'backups')).filter(n => /before-shutdown-class1/.test(n)).length : 0;
    r = await hi('class1', 'shutdown', {}, TEACHER_AUTH);
    ok('班主任可关闭本班 200', r.status === 200 && !!r.json.id, r.raw.slice(0, 120));
    const cmdId = r.json && r.json.id;
    const backupsAfter = fs.existsSync(path.join(DATA_DIR, 'backups'))
      ? fs.readdirSync(path.join(DATA_DIR, 'backups')).filter(n => /before-shutdown-class1/.test(n)).length : 0;
    ok('执行前自动备份已创建', backupsAfter === backupsBefore + 1);

    // 4) 代理轮询与倒计时
    r = await req('GET', '/api/agent/poll?key=class2', undefined, AGENT_AUTH);
    ok('他班轮询为空', r.status === 200 && r.json.commands.length === 0);
    r = await req('GET', '/api/agent/poll?key=class1', undefined, AGENT_AUTH);
    ok('本班收到关机命令', r.status === 200 && r.json.commands.length === 1 && r.json.commands[0].cmd === 'shutdown');
    ok('倒计时固定 300 秒', r.json.commands[0].params.countdownSec === 300);
    ok('命令携带备份名', /^db\./.test(r.json.commands[0].params.backup || ''));
    r = await req('POST', '/api/agent/result', { id: cmdId, result: { ok: true, output: 'scheduled' } }, AGENT_AUTH);
    ok('代理回传结果 200', r.status === 200);

    // 5) 管理员跨班 + 审计隔离
    r = await hi('class2', 'restart', { reason: '放学后统一重启' }, ADMIN_AUTH);
    ok('管理员可重启他班 200', r.status === 200 && !!r.json.id, r.raw.slice(0, 120));
    r = await req('GET', '/api/ops/audit', undefined, TEACHER_AUTH);
    ok('班主任审计仅本班', r.status === 200 && r.json.audit.length > 0 && r.json.audit.every(a => a.key === 'class1'));
    r = await req('GET', '/api/ops/audit', undefined, ADMIN_AUTH);
    ok('管理员审计含所有班', r.status === 200 && r.json.audit.some(a => a.key === 'class2'));
    ok('审计记录班主任角色', r.json.audit.some(a => a.role === 'teacher' && a.authorizedBy === '本班班主任'));
    const persisted = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'));
    ok('审计已写入 db.json', (persisted.opsAudit || []).some(a => a.commandId === cmdId));

    // 6) 取消命令（班主任本班）
    r = await hi('class1', 'cancelShutdown', { reason: '已上课，取消关机' }, TEACHER_AUTH);
    ok('取消命令下发 200', r.status === 200 && !!r.json.id);
    r = await req('GET', '/api/agent/poll?key=class1', undefined, AGENT_AUTH);
    ok('代理收到取消命令', r.status === 200 && r.json.commands.some(c => c.cmd === 'cancelShutdown'));

    // 7) 常规命令仍按班级授权
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shout', params: { text: '测试' }, confirmed: true }, TEACHER_AUTH);
    ok('班主任可对本班喊话', r.status === 200 && !!r.json.id);
    r = await req('POST', '/api/agent/command',
      { key: 'class2', cmd: 'shout', params: { text: '测试' }, confirmed: true }, TEACHER_AUTH);
    ok('班主任不能对他班喊话 403', r.status === 403);
  } catch (e) {
    fail++; console.log('  FAIL 端到端异常 → ' + e.stack);
  } finally {
    child.kill();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) {}
  }

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
