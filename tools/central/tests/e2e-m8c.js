/* M8-C 端到端：代理注册/心跳/轮询/回传 + 老师下发命令（8095） */
'use strict';
const http = require('http');
const PORT = 8095;
const AGENT = { Authorization: 'Bearer m8c_test_token' };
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
  console.log('=== M8-C 端到端验证 ===');
  // 1) 代理鉴权
  let r = await req('POST', '/api/agent/register', { key: 'class1' });
  ok('无令牌注册 401', r.status === 401);
  r = await req('POST', '/api/agent/register', { key: 'class1', version: '8.0.0' }, { Authorization: 'Bearer wrong' });
  ok('错令牌注册 401', r.status === 401);

  // 2) 注册与列表
  r = await req('POST', '/api/agent/register', { key: 'class1', version: '8.0.0-M8C' }, AGENT);
  ok('代理注册 200', r.status === 200 && r.json.ok);
  r = await req('GET', '/api/agent/agents', undefined, { Authorization: 'Bearer m8a_admin_token_test' });
  ok('老师查代理列表 200', r.status === 200 && r.json.agents.some(a => a.key === 'class1' && a.online));

  // 3) 老师下发命令（需管理员）
  r = await req('POST', '/api/agent/command', { key: 'class1', cmd: 'reloadUI', confirmed: true }, AGENT);
  ok('代理令牌不能下发命令（401）', r.status === 401);
  r = await req('POST', '/api/agent/command', { key: 'class1', cmd: 'reloadUI', confirmed: false },
    { Authorization: 'Bearer m8a_admin_token_test' });
  ok('未二次确认 400', r.status === 400);
  r = await req('POST', '/api/agent/command', { key: 'class1', cmd: 'formatC', confirmed: true },
    { Authorization: 'Bearer m8a_admin_token_test' });
  ok('非法命令 400', r.status === 400);
  r = await req('POST', '/api/agent/command', { key: 'class1', cmd: 'shout', params: { text: '测试' }, confirmed: true },
    { Authorization: 'Bearer m8a_admin_token_test' });
  ok('合法命令下发 200', r.status === 200 && !!r.json.id, r.raw.slice(0, 100));
  const cmdId = r.json && r.json.id;

  // 4) 代理轮询只拿到本班命令
  r = await req('GET', '/api/agent/poll?key=class2', undefined, AGENT);
  ok('class2 轮询为空', r.status === 200 && r.json.commands.length === 0);
  r = await req('GET', '/api/agent/poll?key=class1', undefined, AGENT);
  ok('class1 轮到命令', r.status === 200 && r.json.commands.length === 1 && r.json.commands[0].cmd === 'shout');

  // 5) 回传结果 + 老师查状态
  r = await req('POST', '/api/agent/result', { id: cmdId, result: { ok: true, played: true } }, AGENT);
  ok('代理回传结果 200', r.status === 200);
  r = await req('GET', '/api/agent/status?id=' + cmdId, undefined, { Authorization: 'Bearer m8a_admin_token_test' });
  ok('老师查状态 done', r.status === 200 && r.json.status === 'done');
  ok('结果内容正确', r.json.result && r.json.result.played === true);

  console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
