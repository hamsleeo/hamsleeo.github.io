/* M8-B 账号安全单测 */
'use strict';
const S = require('../ops/security.js');
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }

console.log('=== M8-B 账号安全单测 ===');
// 密码强度
ok('拒绝弱密码 Test@123456', S.validatePassword('Test@123456').ok === false);
ok('拒绝弱密码 Class@2026', S.validatePassword('Class@2026').ok === false);
ok('拒绝纯数字', S.validatePassword('1234567890').ok === false);
ok('拒绝纯字母', S.validatePassword('abcdefghij').ok === false);
ok('拒绝少于10位', S.validatePassword('Abc12345').ok === false);
ok('接受强密码', S.validatePassword('Xy7#Kp2@mQ9z').ok === true);

// 随机初始密码
const p1 = S.generateInitialPassword('class1');
const p2 = S.generateInitialPassword('class2');
ok('随机密码通过强度校验', S.validatePassword(p1).ok);
ok('两次生成的密码不同', p1 !== p2);
ok('随机密码长度12', p1.length === 12);

// 登录锁定
const g = new S.LoginGuard({ threshold: 5, lockMs: 15 * 60 * 1000 });
ok('初始未锁定', g.check('13800000000', '1.2.3.4').ok);
for (let i = 1; i <= 4; i++) g.fail('13800000000', '1.2.3.4');
ok('失败4次仍可尝试', g.check('13800000000', '1.2.3.4').ok);
let f = g.fail('13800000000', '1.2.3.4');
ok('第5次触发锁定', f.locked === true);
ok('锁定期内被拒', g.check('13800000000', '1.2.3.4').ok === false);
ok('锁定信息含剩余时间', g.check('13800000000', '1.2.3.4').remainMs > 0);
// 不同 IP 独立计数
ok('其他IP不受影响', g.check('13800000000', '9.9.9.9').ok);
g.success('13800000000', '9.9.9.9');
// 时间推进 16 分钟自动解锁
g._setNow(16 * 60 * 1000);
ok('15分钟后自动解锁', g.check('13800000000', '1.2.3.4').ok);
// 成功登录清除失败记录
g._setNow(0);
g.fail('13900000000', '1.1.1.1');
g.fail('13900000000', '1.1.1.1');
ok('失败2次后仍可尝试', g.check('13900000000', '1.1.1.1').ok);
g.success('13900000000', '1.1.1.1');
ok('成功后记录清零', Object.keys(g.records).every(k => k.indexOf('13900000000') < 0));
ok('审计日志有记录', g.audit.length >= 8);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
