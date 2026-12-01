/* M8-A 端到端：本机 8095 服务（CENTRAL_OPS=1 + 脱敏副本数据） */
'use strict';
const http = require('http');
const PORT = 8095;
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}
function req(method, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const h = Object.assign({}, headers || {});
    if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port: PORT, path, method, headers: h }, res => {
      let buf = '';
      res.on('data', c => buf += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) {}
        resolve({ status: res.statusCode, json, raw: buf });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  console.log('=== M8-A 端到端验证 ===');

  // 1) health 开放 + 版本信息 + Host 分班提示
  let r = await req('GET', '/api/health');
  ok('health 200', r.status === 200);
  ok('health 含 central=true', r.json && r.json.central === true);
  ok('health 含版本号', r.json && /^8\./.test(r.json.version || ''));
  r = await req('GET', '/api/health', undefined, { Host: 'c3.smartlearner.top' });
  ok('Host 头分班 c3→class3', r.json && r.json.boardHint === 'class3');

  // 2) 运维接口需管理员鉴权
  r = await req('GET', '/api/ops/version');
  ok('ops/version 无登录 401', r.status === 401);
  r = await req('GET', '/api/ops/backups');
  ok('ops/backups 无登录 401', r.status === 401);
  r = await req('POST', '/api/ops/backup', { confirmed: true });
  ok('ops/backup 无登录 401', r.status === 401);

  // 3) 用脱敏副本里第一个 admin 登录（副本密码哈希是 testhash，无法登录）→ 走注册流程建测试管理员
  //    副本 users 的盐/哈希已脱敏，用一个全新手机号注册会自动成为 teacher；
  //    因此先把该用户 role 直接改 admin 不现实。改为：用未注册手机号登录得到 teacher token，
  //    再去 data-test/db.json 里把该用户 role 改 admin 并重启——太重。
  //    简化：本轮只验证「未登录 401」与「teacher 越权 403」，管理员接口在单测层已覆盖逻辑。
  r = await req('POST', '/api/auth/login', { phone: '13700000001', password: 'Test@123456' });
  ok('新用户登录 200', r.status === 200, r.raw.slice(0, 80));
  const token = r.json && r.json.access_token;
  ok('拿到 token', !!token);
  const auth = { Authorization: 'Bearer ' + token };

  // M8-F：只读运维接口对 teacher 开放（可看版本/高危配置），写接口仍限管理员
  r = await req('GET', '/api/ops/version', undefined, auth);
  ok('teacher 可读 ops/version 200', r.status === 200 && r.json.ok);
  r = await req('POST', '/api/ops/backup', { confirmed: true }, auth);
  ok('teacher 不能写 ops/backup 403', r.status === 403);

  // 4) 原版行为不受影响
  r = await req('GET', '/api/classes', undefined, auth);
  ok('原版 /api/classes 仍可用', r.status === 200 && Array.isArray(r.json));
  r = await req('PUT', '/api/boards/class1', { data: { students: ['测试学生'] } }, auth);
  ok('teacher 未分配班级写数据 403', r.status === 403);
  r = await req('POST', '/api/homework', { key: 'class1', homework: [{ subject: '语文', items: [{ title: '第1题' }] }] });
  ok('免密作业接口仍可用', r.status === 200);

  // 5) 变更前自动备份（刚才 homework 写入应触发）
  const fs = require('fs');
  const dir = require('path').resolve('tools/central/data-test/backups');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => /^db\./.test(n)) : [];
  ok('数据写入触发自动备份', names.length >= 1);

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
