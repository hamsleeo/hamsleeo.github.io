/* M8-G 端到端：管理员后台建号 + 不开放自助注册（独立端口 8097 + 临时数据）
 * 覆盖：管理员建号、强密码校验、重复手机号拒绝、分配班级、教师越权建号被拒、
 *       已删除手机号拒绝、审计落盘、悬浮球模块清单静态校验。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 8097;
const DATA_DIR = path.resolve(__dirname, '../data-g-test');
const SERVER = path.resolve(__dirname, '../../class-screen/local-server/server.js');
const ADMIN_TOKEN = 'm8g_admin_token';
const TEACHER_TOKEN = 'm8g_teacher_token';
const ADMIN_AUTH = { Authorization: 'Bearer ' + ADMIN_TOKEN };
const TEACHER_AUTH = { Authorization: 'Bearer ' + TEACHER_TOKEN };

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
    { id: 'u_admin', phone: '13800000002', displayName: '管理员', role: 'admin', blocked: false, salt: '', passwordHash: '' },
    { id: 'u_teacher', phone: '13700000001', displayName: '七1班主任', role: 'teacher', blocked: false, salt: '', passwordHash: '' }
  ];
  const classes = ['class1', 'class2'].map(k => ({ board_key: k, class_name: k }));
  const db = {
    users, classes, boards: {}, blocklist: [{ userId: 'u_deleted', display_name: '已删除', phone: '13600000009', blocked_at: Date.now() }],
    opsAudit: [], assignments: [{ userId: 'u_teacher', boardKey: 'class1' }],
    sessions: {
      [ADMIN_TOKEN]: { userId: 'u_admin', expires: Date.now() + 86400000 },
      [TEACHER_TOKEN]: { userId: 'u_teacher', expires: Date.now() + 86400000 }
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
  console.log('=== M8-G 管理员建号 / 禁止自助注册 端到端 ===');
  seedDb();
  // 静态校验：悬浮球模块清单齐全
  const hubPath = path.resolve(__dirname, '../../class-screen/launcher-hub.js');
  const hubSrc = fs.readFileSync(hubPath, 'utf8');
  // M8-I：用户拍板删除视频直播/录制/AI反馈/家校留言/自习音量5项，新增「工具调用」入口
  const expected = ['班级大屏', '文件传输', '考试时钟', '老师留言', '系统设置',
    '学生考勤', '桌面时钟', '计时器', '班级课表', '随机抽取', '学生班务', '工具调用'];
  ok('悬浮球模块清单（M8-I 12 项）', expected.every(n => hubSrc.indexOf("name: '" + n + "'") >= 0));
  ok('已删 5 项不在清单', ['视频直播', '视频录制', 'AI课堂反馈', '家校留言', '自习音量']
    .every(n => hubSrc.indexOf("name: '" + n + "'") < 0));
  ok('悬浮球有宫格面板', hubSrc.indexOf('lh-grid') >= 0 && hubSrc.indexOf('lh-fab') >= 0);
  ok('悬浮球有工具调用面板', hubSrc.indexOf('toolPanel') >= 0 && hubSrc.indexOf('toolShortcuts') >= 0);
  ok('悬浮球跳过布局预览模式', hubSrc.indexOf("get('mode') === 'layout'") >= 0);

  const child = spawn(process.execPath, [SERVER], {
    env: Object.assign({}, process.env, {
      PORT: String(PORT), CENTRAL_OPS: '1', CENTRAL_HIGH_RISK: '1',
      AGENT_TOKEN: 'm8g_test_token', CENTRAL_DATA_DIR: DATA_DIR
    }),
    stdio: 'ignore'
  });
  try {
    if (!await waitHealth()) throw new Error('服务未启动');

    // 1. 自助注册接口不存在（不开放注册）
    const selfReg = await req('POST', '/api/auth/register', { phone: '13500000001', password: 'Aa@12345678', displayName: '张三' });
    ok('自助注册接口被拒绝', selfReg.status === 404 || selfReg.status === 400);

    // 2. 教师不可建号
    const teacherCreate = await req('POST', '/api/users', { phone: '13500000002', password: 'Aa@12345678', displayName: '越权' }, TEACHER_AUTH);
    ok('班主任建号被拒 403', teacherCreate.status === 403);

    // 3. 管理员建号成功
    const created = await req('POST', '/api/users', { phone: '13500000003', password: 'Aa@12345678', displayName: '八1班主任' }, ADMIN_AUTH);
    ok('管理员建号成功', created.status === 200 && created.json && created.json.user_id, JSON.stringify(created.json));
    ok('返回初始密码', created.json && created.json.initialPassword === 'Aa@12345678');
    ok('新账号为教师', created.json && created.json.role === 'teacher');
    const newId = created.json && created.json.user_id;

    // 4. 弱密码被拒
    const weak = await req('POST', '/api/users', { phone: '13500000004', password: '123456', displayName: '弱密码' }, ADMIN_AUTH);
    ok('弱密码被拒', weak.status === 400);

    // 5. 重复手机号被拒
    const dup = await req('POST', '/api/users', { phone: '13500000003', password: 'Aa@12345678', displayName: '重复' }, ADMIN_AUTH);
    ok('重复手机号被拒', dup.status === 400);

    // 6. 停用名单手机号被拒
    const blocked = await req('POST', '/api/users', { phone: '13600000009', password: 'Aa@12345678', displayName: '已删除' }, ADMIN_AUTH);
    ok('停用手机号被拒', blocked.status === 400);

    // 7. 分配班级成功
    const assign = await req('POST', '/api/users/' + newId + '/assign', { boardKey: 'class2' }, ADMIN_AUTH);
    ok('分配班级成功', assign.status === 200);
    const users = await req('GET', '/api/users', undefined, ADMIN_AUTH);
    const row = (users.json || []).find(u => u.user_id === newId);
    ok('新账号已绑定 class2', row && (row.classes || []).indexOf('class2') >= 0);

    // 8. 审计落盘
    const db = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'));
    ok('建号审计落盘', (db.opsAudit || []).some(a => a.action === 'create-user' && a.user === '八1班主任'));
    ok('审计手机号脱敏', !(JSON.stringify(db.opsAudit || []).indexOf('13500000003') >= 0));

    // 9. 新账号可登录且必须改密
    const login = await req('POST', '/api/auth/login', { phone: '13500000003', password: 'Aa@12345678' });
    ok('新账号可登录', login.status === 200 && !!login.json.access_token);
  } finally {
    child.kill();
  }
  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
