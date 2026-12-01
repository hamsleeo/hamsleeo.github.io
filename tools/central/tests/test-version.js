/* M8-A 版本契约单测：复现第一版「旧副本打包」事故 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../ops/version.js');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }
function mkRoot(commit) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'm8ver-'));
  fs.mkdirSync(path.join(d, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
  fs.writeFileSync(path.join(d, '.git', 'refs', 'heads', 'main'), commit + '\n', 'utf8');
  return d;
}
function writeVer(d, obj) { fs.writeFileSync(path.join(d, 'VERSION.json'), JSON.stringify(obj), 'utf8'); }
const fullFeatures = { versionContract: 1, autoBackup: 1, taskScheduler: 1, tunnelGuardian: 1, strongPassword: 1, localProxy: 1, controlledPowerOps: 1, doubleConfirmPower: 1, launcherGrid: 1, adminCreatedAccounts: 1, opsCommandsAndReceipts: 1, adminResetPassword: 1, settingsPinLock: 1, attendanceStats: 1, subjectTeacher: 1, mobileH5: 1, quoteLibrary: 1, launcherCustomize: 1, fileTransfer: 1, toolShortcuts: 1, noBuiltinWallpapers: 1, trimmedModules: 1, scheduleOcr: 1 };

console.log('=== M8-A 版本契约单测 ===');
let d = mkRoot('b1c2361a'.padEnd(40, '0'));
writeVer(d, { version: '8.0.0', baseCommit: 'b1c2361', features: fullFeatures });
ok('结构校验通过', V.readVersion(d).ok);
ok('构建校验通过（commit 一致）', V.verifyBuild(d, true).ok);
ok('读取 HEAD 正确', V.currentCommit(d) === 'b1c2361');

// 复现事故：部署副本 commit 落后
writeVer(d, { version: '11.59', baseCommit: 'a73d286', features: fullFeatures });
let r = V.verifyBuild(d, true);
ok('旧 commit 被拒绝', r.ok === false && /版本错配/.test(r.error));
ok('错误信息含旧commit与新HEAD', /a73d286/.test(r.error) && /b1c2361/.test(r.error));

// 特性未完成时禁止打包
writeVer(d, { version: '8.0.0-M8A', baseCommit: 'b1c2361', features: Object.assign({}, fullFeatures, { strongPassword: 0 }) });
r = V.verifyBuild(d, true);
ok('未完成特性禁止打包', r.ok === false && /strongPassword/.test(r.error));
ok('阶段性校验（不要求完成）可通过', V.verifyBuild(d, false).ok);

// 结构缺失
writeVer(d, { version: '8.0.0', baseCommit: 'b1c2361', features: { versionContract: 1 } });
ok('特性字段缺失被检测', V.readVersion(d).ok === false);

// 非 git 目录
d = fs.mkdtempSync(path.join(os.tmpdir(), 'm8nogit-'));
writeVer(d, { version: '8.0.0', baseCommit: 'b1c2361', features: fullFeatures });
ok('非 git 目录被拒绝', V.verifyBuild(d, true).ok === false);

// manifest 校验和
d = mkRoot('b1c2361a'.padEnd(40, '0'));
fs.writeFileSync(path.join(d, 'a.js'), 'console.log(1)');
const mf = V.buildManifest(d, ['a.js', 'missing.js']);
ok('manifest 只含存在文件', Object.keys(mf).length === 1 && !!mf['a.js']);
ok('manifest 校验通过', V.verifyManifest(d, mf).ok);
fs.writeFileSync(path.join(d, 'a.js'), 'console.log(2)');
ok('文件被替换后校验失败', V.verifyManifest(d, mf).ok === false);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
