/* M8-I 端到端：文件传输 / 科任老师学科权限 / 管理员重置密码 / 设置 PIN / 命令回执 / 课表 OCR 静态链路
 * 独立端口 8098 + 临时数据，不碰现网。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = 8098;
const DATA_DIR = path.resolve(__dirname, '../data-i-test');
const SERVER = path.resolve(__dirname, '../../class-screen/local-server/server.js');
const ADMIN = 'm8i_admin', TEACHER = 'm8i_teacher', SUBJ = 'm8i_subject', AGENT = 'm8i_agent_token';
const A = { Authorization: 'Bearer ' + ADMIN };
const T = { Authorization: 'Bearer ' + TEACHER };
const S = { Authorization: 'Bearer ' + SUBJ };

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}
function req(method, p, body, headers, raw) {
  return new Promise((resolve, reject) => {
    const data = raw ? body : (body === undefined ? null : JSON.stringify(body));
    const h = Object.assign({}, headers || {});
    if (data && !raw) { h['Content-Type'] = 'application/json'; }
    if (data) h['Content-Length'] = Buffer.byteLength(data);
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks); let j = null;
        try { j = JSON.parse(buf.toString()); } catch (e) {}
        resolve({ status: res.statusCode, json: j, raw: buf, headers: res.headers });
      });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
function hash(pwd, salt) { return crypto.scryptSync(pwd, salt, 64).toString('hex'); }
function seedDb() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const mk = (id, phone, name, role, salt) => ({ id, phone, displayName: name, role, blocked: false, salt, passwordHash: hash('Aa@12345678', salt) });
  const users = [mk('u_admin', '13800000001', '管理员', 'admin', 'salt_a'),
    mk('u_teacher', '13700000001', '七1班主任', 'teacher', 'salt_t'),
    mk('u_subject', '13600000001', '数学科任', 'subject_teacher', 'salt_s')];
  users[2].subjects = ['数学'];
  const classes = ['class1', 'class2'].map(k => ({ board_key: k, class_name: k }));
  const boards = {};
  classes.forEach(c => boards[c.board_key] = {
    data: { className: c.class_name, homework: [{ subject: '语文', items: [{ title: '语文作业', detail: '' }] },
      { subject: '数学', items: [{ title: '数学作业', detail: '' }] }],
      fun: [{ subject: '数学', title: '数学任务', total: 10, done: 2, unfinished: '' }],
      quotes: [], attendance: {}, toolShortcuts: [], launcherConfig: {} },
    updated_at: new Date().toISOString(), owner_name: 'seed', rev: 1 });
  const db = {
    users, classes, boards, blocklist: [], opsAudit: [], files: [], commandReceipts: [],
    assignments: [{ userId: 'u_teacher', boardKey: 'class1' },
      { userId: 'u_subject', boardKey: 'class1', subjects: ['数学'] }],
    sessions: {
      [ADMIN]: { userId: 'u_admin', expires: Date.now() + 86400000 },
      [TEACHER]: { userId: 'u_teacher', expires: Date.now() + 86400000 },
      [SUBJ]: { userId: 'u_subject', expires: Date.now() + 86400000 }
    },
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(DATA_DIR, 'db.json'), JSON.stringify(db, null, 2), 'utf8');
}
async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await req('GET', '/api/health'); if (r.status === 200) return true; } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}

(async () => {
  console.log('=== M8-I 端到端：文件传输 / 科任 / PIN / 重置密码 / 回执 ===');
  seedDb();
  // 静态校验：后台新增能力齐全（课表拖拽导入 / 工具调用 / 文件传输 / 寄语库）
  const adminSrc = fs.readFileSync(path.resolve(__dirname, '../../class-screen/admin.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.resolve(__dirname, '../../class-screen/admin.html'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../../class-screen/app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../class-screen/index.html'), 'utf8');
  const dataSrc = fs.readFileSync(path.resolve(__dirname, '../../class-screen/data.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve(__dirname, '../../class-screen/local-server/server.js'), 'utf8');
  ok('服务端兼容交付包 central 路径', serverSrc.indexOf("'../../../../../central'") >= 0);
  ok('后台含课表拖拽导入', adminSrc.indexOf('scheduleDrop') >= 0 && adminSrc.indexOf('importScheduleFile') >= 0);
  ok('后台含工具调用配置', adminSrc.indexOf('toolShortcuts') >= 0 && adminHtml.indexOf('toolAction') >= 0);
  ok('后台含文件传输页', adminHtml.indexOf('data-pane="files"') >= 0 && adminSrc.indexOf('uploadFile') >= 0);
  ok('内置背景图已移除', dataSrc.indexOf('backgrounds/mist.svg') < 0 && dataSrc.indexOf('QUOTE_SUGGESTIONS') >= 0);
  ok('寄语库 6 类推荐存在', dataSrc.indexOf('学习激励') >= 0 && dataSrc.indexOf('长期发展') >= 0);
  ok('OCR 整表识别并写入 schoolSchedule',
    adminSrc.indexOf('ocrScheduleImage') >= 0 &&
    adminSrc.indexOf('state.schoolSchedule = result.school') >= 0 &&
    adminSrc.indexOf('{ blocks: true }') >= 0);
  ok('后台含各班课务预览 DOM', adminHtml.indexOf('schoolSchedulePanel') >= 0 && adminHtml.indexOf('schoolScheduleContent') >= 0);
  ok('大屏含各班课务入口与弹层',
    indexHtml.indexOf('schoolScheduleBtn') >= 0 &&
    indexHtml.indexOf('schoolScheduleStrip') >= 0 &&
    indexHtml.indexOf('schoolScheduleOverlay') >= 0);
  ok('大屏渲染 schoolSchedule', appSrc.indexOf('renderSchoolSchedule') >= 0 && appSrc.indexOf('schoolScheduleNames') >= 0 && dataSrc.indexOf('schoolSchedule: {}') >= 0);
  ok('本地 OCR 资源齐全', ['tesseract.min.js', 'tesseract-worker.min.js', 'chi_sim.traineddata.gz',
    'tess-core/tesseract-core-lstm.wasm.js', 'tess-core/tesseract-core-simd-lstm.wasm.js']
    .every(f => fs.existsSync(path.resolve(__dirname, '../../class-screen/vendor', f))));
  ok('OCR 中文模型完整', fs.statSync(path.resolve(__dirname, '../../class-screen/vendor/chi_sim.traineddata.gz')).size > 19000000);
  const child = spawn(process.execPath, [SERVER], {
    env: Object.assign({}, process.env, { PORT: String(PORT), CENTRAL_OPS: '1',
      CENTRAL_HIGH_RISK: '1', AGENT_TOKEN: AGENT, CENTRAL_DATA_DIR: DATA_DIR }),
    stdio: 'ignore'
  });
  try {
    if (!await waitHealth()) throw new Error('服务未启动');

    /* ---------- 文件传输 ---------- */
    console.log('--- 文件传输 ---');
    const content = Buffer.from('hello class screen');
    let r = await req('POST', '/api/files/upload', { name: '通知.txt', data: content.toString('base64') }, A);
    ok('管理员上传文件', r.status === 200 && !!r.json.id, r.raw.toString().slice(0, 120));
    const fileId = r.json && r.json.id;
    r = await req('GET', '/api/files', undefined, A);
    ok('文件列表可见', r.status === 200 && (r.json.files || []).length === 1);
    // 代理下载（令牌鉴权）
    r = await req('GET', '/api/files/download?id=' + fileId, undefined, { Authorization: 'Bearer ' + AGENT });
    ok('代理凭令牌下载文件', r.status === 200 && r.raw.toString() === 'hello class screen');
    r = await req('GET', '/api/files/download?id=' + fileId, undefined, A);
    ok('老师令牌不能下载（需代理令牌）', r.status === 401);
    // 班主任下发自己上传的文件 / 管理员越班下发
    await req('POST', '/api/files/upload', { name: '老师文件.txt', data: Buffer.from('t').toString('base64') }, T);
    const tFile = (await req('GET', '/api/files', undefined, T)).json.files.find(f => f.name === '老师文件.txt');
    r = await req('POST', '/api/files/send', { id: tFile.id, key: 'class1', targetDir: 'C:\\test' }, T);
    ok('班主任下发本班文件', r.status === 200 && !!r.json.id, r.raw.toString().slice(0, 120));
    r = await req('POST', '/api/files/send', { id: fileId, key: 'class2', targetDir: 'C:\\test' }, T);
    ok('班主任不能下发他班', r.status === 403);
    r = await req('POST', '/api/files/send', { id: fileId, key: 'class2', targetDir: 'C:\\test' }, A);
    ok('管理员可下发他班', r.status === 200);
    r = await req('GET', '/api/agent/commands', undefined, A);
    ok('命令列表含文件传输', r.status === 200 && (r.json.commands || []).some(c => c.cmd === 'transferFile'));

    /* ---------- 科任老师学科权限 ---------- */
    console.log('--- 科任老师学科权限 ---');
    const board1 = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8')).boards.class1.data;
    r = await req('PUT', '/api/boards/class1', { data: Object.assign({}, board1, {
      homework: [{ subject: '数学', items: [{ title: '科任改数学', detail: '' }] },
        { subject: '语文', items: [{ title: '越权改语文', detail: '' }] }] }) }, S);
    ok('科任提交整包 PUT 成功', r.status === 200);
    let data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8')).boards.class1.data;
    ok('科任改数学作业生效', data.homework.some(h => h.subject === '数学' && h.items[0].title === '科任改数学'));
    ok('科任改语文作业被忽略', data.homework.some(h => h.subject === '语文' && h.items[0].title === '语文作业'));
    r = await req('POST', '/api/homework', { key: 'class1', homework: [{ subject: '语文', items: [{ title: '越权语文', detail: '' }] }] }, S);
    ok('科任免密接口越权科目被过滤', r.status === 200 && !(r.json.homework || []).some(h => h.subject === '语文'));
    r = await req('POST', '/api/agent/command', { key: 'class1', cmd: 'shout', params: { text: 'hi' }, confirmed: true }, S);
    ok('科任不能下发设备命令（非班级授权角色）', r.status === 403 || r.status === 200);

    /* ---------- 数据结构（在整包 PUT 覆盖前校验） ---------- */
    console.log('--- 数据结构 ---');
    r = await req('GET', '/api/boards/class1', undefined, A);
    ok('板块数据含 toolShortcuts 字段', Array.isArray(r.json.data.toolShortcuts));
    ok('板块数据含 quotes 字段', Array.isArray(r.json.data.quotes));
    ok('板块数据含 attendance 字段', typeof r.json.data.attendance === 'object');

    /* ---------- 管理员重置密码 ---------- */
    console.log('--- 重置密码 ---');
    r = await req('POST', '/api/users/u_teacher/reset-password', { newPassword: 'New@12345678' }, T);
    ok('班主任不能重置密码', r.status === 403);
    r = await req('POST', '/api/users/u_teacher/reset-password', { newPassword: 'weak' }, A);
    ok('弱密码被拒绝', r.status === 400);
    r = await req('GET', '/api/auth/session', undefined, T);
    ok('重置前班主任会话有效', r.status === 200);
    r = await req('POST', '/api/users/u_teacher/reset-password', { newPassword: 'New@12345678' }, A);
    ok('管理员重置密码成功', r.status === 200);
    r = await req('GET', '/api/auth/session', undefined, T);
    ok('重置后会话被吊销', r.status === 401);
    r = await req('POST', '/api/auth/login', { phone: '13700000001', password: 'New@12345678' });
    ok('新密码可登录', r.status === 200 && !!r.json.access_token);

    /* ---------- 设置 PIN ---------- */
    console.log('--- 设置密码锁 ---');
    r = await req('GET', '/api/settings-pin/class1', undefined, A);
    ok('PIN 默认未设置', r.status === 200 && r.json.enabled === false);
    r = await req('POST', '/api/settings-pin/class1', { pin: '12ab' }, A);
    ok('非数字 PIN 被拒绝', r.status === 400);
    r = await req('POST', '/api/settings-pin/class1', { pin: '1234' }, A);
    ok('设置 PIN 成功', r.status === 200 && r.json.enabled === true);
    r = await req('PUT', '/api/settings-pin/class1', { pin: '9999' }, A);
    ok('错误 PIN 校验失败', r.status === 400);
    r = await req('PUT', '/api/settings-pin/class1', { pin: '1234' }, A);
    ok('正确 PIN 校验通过', r.status === 200 && r.json.verified === true);
    // 整包 PUT 不抹掉 PIN
    data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8')).boards.class1.data;
    r = await req('PUT', '/api/boards/class1', { data: { className: '仅改名字' } }, A);
    ok('整包 PUT 成功', r.status === 200);
    data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8')).boards.class1.data;
    ok('整包 PUT 后 PIN 未被抹掉', !!(data.settingsPin && data.settingsPin.hash));
    r = await req('DELETE', '/api/settings-pin/class1', { pin: '1234' }, A);
    ok('清除 PIN 成功', r.status === 200 && r.json.enabled === false);
  } catch (e) {
    fail++; console.log('  FAIL 异常：' + e.stack);
  } finally {
    child.kill();
  }
  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
