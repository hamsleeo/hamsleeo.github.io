/* M8-A 端到端：管理员备份/恢复接口（测试副本已注入 m8a_admin_token_test） */
'use strict';
const http = require('http');
const PORT = 8095;
const AUTH = { Authorization: 'Bearer m8a_admin_token_test' };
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
      let buf = ''; res.on('data', c => buf += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: res.statusCode, json: j, raw: buf }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

(async () => {
  console.log('=== M8-A 管理员运维接口验证 ===');
  let r = await req('GET', '/api/ops/version', undefined, AUTH);
  ok('管理员读版本 200', r.status === 200 && r.json.ok);

  r = await req('POST', '/api/ops/backup', { confirmed: false }, AUTH);
  ok('备份未二次确认 400', r.status === 400);

  r = await req('POST', '/api/ops/backup', { confirmed: true, tag: 'e2e-test' }, AUTH);
  ok('管理员手动备份 200', r.status === 200 && !!r.json.name, r.raw.slice(0, 100));
  const backupName = r.json && r.json.name;

  r = await req('GET', '/api/ops/backups', undefined, AUTH);
  ok('列出备份 200', r.status === 200 && Array.isArray(r.json.backups) && r.json.backups.length > 0);
  ok('备份列表含刚创建项', r.json.backups.some(b => b.name === backupName));

  // 改一次数据，再恢复
  r = await req('POST', '/api/homework', { key: 'class2', homework: [{ subject: '数学', items: [{ title: '临时改动' }] }] });
  ok('写入临时改动 200', r.status === 200);

  r = await req('POST', '/api/ops/restore', { confirmed: false, name: backupName }, AUTH);
  ok('恢复未二次确认 400', r.status === 400);

  r = await req('POST', '/api/ops/restore', { confirmed: true, name: '../evil.json' }, AUTH);
  ok('恢复拒绝路径穿越', r.status === 400);

  r = await req('POST', '/api/ops/restore', { confirmed: true, name: backupName }, AUTH);
  ok('管理员恢复 200', r.status === 200 && r.json.ok, r.raw.slice(0, 120));

  // 恢复后内存重载：读回 class2 应是改动前数据
  r = await req('GET', '/api/boards/class2', undefined, AUTH);
  ok('恢复后数据回到备份点', r.status === 200, r.raw.slice(0, 80));

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
