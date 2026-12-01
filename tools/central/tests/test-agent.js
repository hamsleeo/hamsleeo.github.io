/* M8-C 极简代理通道单测 */
'use strict';
const A = require('../ops/agent.js');
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }

console.log('=== M8-C 代理通道单测 ===');
const hub = new A.AgentHub();

// 注册与在线
hub.register('class1', '8.0.0');
ok('注册后在线', hub.online('class1'));
ok('未注册班级离线', !hub.online('class2'));
ok('班级列表含 class1', hub.list().length === 1 && hub.list()[0].key === 'class1');

// 命令白名单与二次确认
ok('未确认被拒', hub.issue('class1', 'reloadUI', {}, '管理员', false).ok === false);
ok('非法命令被拒', hub.issue('class1', 'formatC', {}, '管理员', true).ok === false);
const issued = hub.issue('class1', 'shout', { text: '测试' }, '管理员', true);
ok('合法命令下发成功', issued.ok);

// 轮询只取本班
const poll1 = hub.poll('class1');
ok('class1 轮到命令', poll1.length === 1 && poll1[0].cmd === 'shout');
ok('class2 轮不到命令', hub.poll('class2').length === 0);
ok('重复轮询不再返回', hub.poll('class1').length === 0);

// 回传结果
ok('结果回传成功', hub.result(issued.id, { ok: true, played: true }).ok);
ok('状态变为 done', hub.status(issued.id).status === 'done');
ok('结果内容正确', hub.status(issued.id).result.played === true);
ok('不存在命令回传被拒', hub.result('none', {}).ok === false);
ok('审计含下发与回传', hub.audit.filter(a => a.action === 'issue').length === 1 &&
  hub.audit.filter(a => a.action === 'result').length === 1);

// 在线超时
const hub2 = new A.AgentHub();
hub2.register('class3');
const fake = hub2.agents['class3'];
fake.lastSeen = Date.now() - A.AGENT_TTL - 1000;
ok('心跳超时判定离线', !hub2.online('class3'));

// M8-F 受控高危命令（班主任本班 / 管理员全部）
console.log('--- M8-F 受控高危命令 ---');
const strict = new A.AgentHub();
ok('高危命令默认关闭', strict.issue('class1', 'shutdown', { reason: '放学后维护' }, '班主任', true, { authorized: true }).ok === false);
const risk = new A.AgentHub({ highRiskEnabled: true });
ok('isHighRisk 识别关机', A.isHighRisk('shutdown') === true);
ok('isHighRisk 不误判喊话', A.isHighRisk('shout') === false);
ok('高危需班级授权', risk.issue('class1', 'shutdown', { reason: '放学后维护' }, '未授权用户', true).ok === false);
ok('高危缺原因被拒', risk.issue('class1', 'shutdown', {}, '班主任', true, { authorized: true }).ok === false);
const power = risk.issue('class1', 'shutdown', { reason: '放学后统一维护' }, '七1班主任', true,
  { authorized: true, operatorRole: 'teacher', backup: 'db.before-shutdown.json' });
ok('班主任+原因下发成功', power.ok === true);
const pc = risk.commands.find(c => c.id === power.id);
ok('倒计时固定 300 秒', pc.params.countdownSec === 300);
ok('执行前备份名写入命令', pc.params.backup === 'db.before-shutdown.json');
ok('高危审计含原因', risk.audit.some(a => a.action === 'issue' && a.cmd === 'shutdown' && a.reason === '放学后统一维护'));
ok('审计记录操作角色', risk.audit.some(a => a.operatorRole === 'teacher'));
const restart = risk.issue('class1', 'restart', { reason: '维护后重启', countdownSec: 10 }, '管理员', true,
  { authorized: true, operatorRole: 'admin' });
const rc = risk.commands.find(c => c.id === restart.id);
ok('管理员授权也可下发', restart.ok === true);
ok('调用方缩短倒计时被忽略', rc.params.countdownSec === 300);
ok('取消命令可下发', risk.issue('class1', 'cancelShutdown', { reason: '已上课，取消' }, '七1班主任', true,
  { authorized: true, operatorRole: 'teacher' }).ok === true);
ok('普通命令仍可直接下发', risk.issue('class1', 'reloadUI', {}, '管理员', true).ok === true);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
