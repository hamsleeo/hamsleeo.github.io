/* M8-A 备份恢复模块单测：纯 Node，零依赖，不触碰真实 data */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('../ops/backup.js');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'm8backup-')); }
function writeDb(dir, obj) { fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(obj), 'utf8'); }

console.log('=== M8-A 备份恢复单测 ===');
let d = tmpDir();
writeDb(d, { boards: { class1: { rev: 1 } }, users: [] });

// 1. 基本备份
let n = B.backupDb(d, 'before-config');
ok('备份生成文件', !!n && fs.existsSync(path.join(d, 'backups', n)));
ok('备份内容与源一致', fs.readFileSync(path.join(d, 'backups', n), 'utf8') === fs.readFileSync(path.join(d, 'db.json'), 'utf8'));
ok('备份名含 tag', /before-config/.test(n));

// 2. 修改源，再恢复
writeDb(d, { boards: { class1: { rev: 99 } }, users: ['changed'] });
let r = B.restoreBackup(d, n);
ok('恢复成功', r.ok === true);
ok('恢复后内容回到旧版', JSON.parse(fs.readFileSync(path.join(d, 'db.json'), 'utf8')).boards.class1.rev === 1);
ok('恢复前自动做安全快照', !!r.safetyBackup && /before-restore/.test(r.safetyBackup));

// 3. 路径穿越防护
ok('拒绝 ../ 穿越名', B.resolveBackup(d, '../db.json') === null);
ok('拒绝非规则名', B.resolveBackup(d, 'evil.json') === null);
ok('拒绝不存在备份', B.resolveBackup(d, 'db.20260101-000000.nope.json') === null);

// 4. 损坏备份拒绝恢复
const badName = 'db.20260101-000000.bad.json';
fs.writeFileSync(path.join(d, 'backups', badName), '{bad json', 'utf8');
const before = fs.readFileSync(path.join(d, 'db.json'), 'utf8');
r = B.restoreBackup(d, badName);
ok('损坏备份被拒绝', r.ok === false && /损坏/.test(r.error));
ok('拒绝后源数据未变', fs.readFileSync(path.join(d, 'db.json'), 'utf8') === before);

// 5. 保留份数上限
d = tmpDir();
writeDb(d, { n: 0 });
for (let i = 0; i < 25; i++) {
  writeDb(d, { n: i });
  B.backupDb(d, 'loop');
}
const list = B.listBackups(d);
ok('备份保留上限 20 份', list.length === 20);
ok('列表按时间倒序', list[0].name > list[list.length - 1].name);

// 6. 定时备份
d = tmpDir();
writeDb(d, { n: 1 });
const sch = B.startSchedule(d, 1);
ok('定时备份返回 timer', !!sch.timer && sch.intervalHours === 1);
clearInterval(sch.timer);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
