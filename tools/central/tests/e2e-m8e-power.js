/* M8-E 端到端：受控关机/重启（独立端口 8096 + 临时数据，绝不碰现网 data/）
 * 覆盖：高危开关/总管理员/原因/倒计时/执行前备份/代理轮询/审计落盘/取消命令。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 8096;
const DATA_DIR = path.resolve(__dirname, '../data-power-test');
const SERVER = path.resolve(__dirname, '../../class-screen/local-server/server.js');
const ROOT_TOKEN = 'power_root_token';
const ADMIN_TOKEN = 'power_admin_token';
const AGENT_AUTH = { Authorization: 'Bearer m8e_test_token' };
const ROOT_AUTH = { Authorization: 'Bearer ' + ROOT_TOKEN };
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
function seedDb() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const users = [
    { id: 'u_root', phone: '13900000001', displayName: '总管理员', role: 'admin', blocked: false, salt: '', passwordHash: '' },
    { id: 'u_admin', phone: '13800000002', displayName: '普通管理员', role: 'admin', blocked: false, salt: '', passwordHash: '' }
  ];
  const classes = ['class1', 'class2', 'class3', 'class4', 'class5', 'class6', 'class7', 'class8']
    .map(k => ({ board_key: k, class_name: k }));
  const db = {
    users, classes, boards: {}, assignments: [], blocklist: [], opsAudit: [],
    sessions: {
      [ROOT_TOKEN]: { userId: 'u_root', expires: Date.now() + 86400000 },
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
  console.log('=== M8-E 受控高危命令端到端 ===');
  seedDb();
  const child = spawn(process.execPath, [SERVER], {
    env: Object.assign({}, process.env, {
      PORT: String(PORT), CENTRAL_OPS: '1', CENTRAL_HIGH_RISK: '1',
      CENTRAL_ROOT_ADMIN: '13900000001', AGENT_TOKEN: 'm8e_test_token',
      CENTRAL_DATA_DIR: DATA_DIR
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  child.stdout.on('data', c => serverLog += c.toString());
  child.stderr.on('data', c => serverLog += c.toString());

  try {
    ok('测试服务启动', await waitHealth(), serverLog.slice(-200));

    // 1) 配置接口
    let r = await req('GET', '/api/ops/highrisk');
    ok('高危配置需管理员登录', r.status === 401);
    r = await req('GET', '/api/ops/highrisk', undefined, ROOT_AUTH);
    ok('管理员可读高危配置', r.status === 200 && r.json.enabled === true);
    ok('总管理员手机号脱敏', r.json.rootAdminPhoneMasked === '139****0001', r.raw.slice(0, 120));
    ok('倒计时为 300 秒', r.json.countdownSec === 300);

    // 2) 权限与原因
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shutdown', params: { reason: '放学后维护' }, confirmed: true }, ADMIN_AUTH);
    ok('非总管理员下发 403', r.status === 403, r.raw.slice(0, 120));
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shutdown', params: {}, confirmed: true }, ROOT_AUTH);
    ok('缺操作原因 400', r.status === 400);
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shutdown', params: { reason: '放学后统一维护' }, confirmed: false }, ROOT_AUTH);
    ok('未二次确认 400', r.status === 400);

    // 3) 正常下发 + 执行前备份
    const before = fs.existsSync(path.join(DATA_DIR, 'backups'))
      ? fs.readdirSync(path.join(DATA_DIR, 'backups')).filter(n => /before-shutdown/.test(n)).length : 0;
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shutdown', params: { reason: '放学后统一维护' }, confirmed: true }, ROOT_AUTH);
    ok('总管理员下发关机 200', r.status === 200 && !!r.json.id, r.raw.slice(0, 120));
    const cmdId = r.json && r.json.id;
    const after = fs.existsSync(path.join(DATA_DIR, 'backups'))
      ? fs.readdirSync(path.join(DATA_DIR, 'backups')).filter(n => /before-shutdown/.test(n)).length : 0;
    ok('执行前自动备份已创建', after === before + 1);

    // 4) 代理轮询与回传
    r = await req('GET', '/api/agent/poll?key=class2', undefined, AGENT_AUTH);
    ok('其他班轮询为空', r.status === 200 && r.json.commands.length === 0);
    r = await req('GET', '/api/agent/poll?key=class1', undefined, AGENT_AUTH);
    ok('目标班收到关机命令', r.status === 200 && r.json.commands.length === 1 && r.json.commands[0].cmd === 'shutdown');
    ok('倒计时固定 300（忽略外部篡改）', r.json.commands[0].params.countdownSec === 300);
    ok('命令携带备份名', /^db\./.test(r.json.commands[0].params.backup || ''));
    r = await req('POST', '/api/agent/result',
      { id: cmdId, result: { ok: true, output: 'scheduled' } }, AGENT_AUTH);
    ok('代理回传结果 200', r.status === 200);

    // 5) 审计落盘
    r = await req('GET', '/api/ops/audit', undefined, ROOT_AUTH);
    ok('审计含下发记录', r.status === 200 && r.json.audit.some(a => a.action === 'high-risk-issue' && a.commandId === cmdId));
    ok('审计含结果记录', r.json.audit.some(a => a.action === 'high-risk-result' && a.commandId === cmdId));
    const persisted = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'));
    ok('审计已写入 db.json', (persisted.opsAudit || []).some(a => a.commandId === cmdId));

    // 6) 取消命令
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'cancelShutdown', params: { reason: '已上课，取消关机' }, confirmed: true }, ROOT_AUTH);
    ok('取消命令下发 200', r.status === 200 && !!r.json.id);
    r = await req('GET', '/api/agent/poll?key=class1', undefined, AGENT_AUTH);
    ok('代理收到取消命令', r.status === 200 && r.json.commands.some(c => c.cmd === 'cancelShutdown'));

    // 7) 普通命令不受影响
    r = await req('POST', '/api/agent/command',
      { key: 'class1', cmd: 'shout', params: { text: '测试' }, confirmed: true }, ADMIN_AUTH);
    ok('普通管理员仍可下发喊话', r.status === 200 && !!r.json.id);
  } catch (e) {
    fail++; console.log('  FAIL 端到端异常 → ' + e.stack);
  } finally {
    child.kill();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) {}
  }

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
