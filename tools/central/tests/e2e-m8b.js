/* M8-B 端到端：登录锁定 + 关闭自动注册 + 强密码（本机 8095） */
'use strict';
const http = require('http');
const PORT = 8095;
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}
function login(phone, pwd) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ phone, password: pwd });
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api/auth/login', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
      let buf = ''; res.on('data', c => buf += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: res.statusCode, json: j, raw: buf }); });
    });
    r.on('error', reject); r.write(data); r.end();
  });
}

(async () => {
  console.log('=== M8-B 端到端验证 ===');

  // 1) 集中版关闭自动注册：新手机号无法注册
  let r = await login('13712345678', 'Whatever@123');
  ok('新手机号无法自动注册（401）', r.status === 401, 'status=' + r.status);

  // 2) 登录锁定：同一手机号连续 5 次错误后 429
  const phone = '13700009999';
  let statuses = [];
  for (let i = 0; i < 5; i++) {
    r = await login(phone, 'Wrong@1234');
    statuses.push(r.status);
  }
  ok('前4次返回401', statuses.slice(0, 4).every(s => s === 401), statuses.join(','));
  ok('第5次触发锁定返回429', statuses[4] === 429, statuses.join(','));
  ok('锁定提示含分钟数', /分钟/.test(r.json && r.json.error || ''));
  // 第6次即便密码正确也被锁
  r = await login(phone, 'Correct@1234');
  ok('锁定期内正确密码也被拒', r.status === 429);

  // 3) 其他手机号不受影响（独立计数）
  r = await login('13711111111', 'Wrong@1234');
  ok('其他手机号未被误锁', r.status === 401);

  // 4) 已存在账号正常登录仍可用（测试副本里有 admin 会话注入账号，用其 phone + 错误密码验证不锁死）
  //    用另一未锁定账号做"密码错误但仍401非429"已由第3项覆盖。

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
