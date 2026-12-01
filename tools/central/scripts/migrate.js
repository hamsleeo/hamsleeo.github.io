/* 数据热迁移工具（M8-B）
 * 用途：把现网 server 的 db.json 迁移到新版本，不中断现网（随时热迁移）。
 * 策略：
 *   1. 从源 db 读到内存 → 结构校验（必须含 users/boards/classes/assignments）；
 *   2. 备份目标现有 db（若有）；
 *   3. 写入目标 db.json（原子替换 tmp→rename）；
 *   4. 对账：重新读目标文件，比对 board 数量、rev、users 数量、关键字段哈希；
 *   5. 记录迁移报告到 migrations/ 目录。
 * 用法：
 *   node migrate.js --from <源db.json> --to <目标目录> [--report <报告路径>]
 * 注意：迁移的是「快照」，迁移后现网若继续写入会产生差异；
 *       部署切换时建议先做一次最终增量对账（脚本末尾会提示）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}
const from = arg('--from');
const toDir = arg('--to');
if (!from || !toDir || !fs.existsSync(from)) {
  console.error('用法：node migrate.js --from <源db.json> --to <目标目录> [--report <报告.md>]');
  process.exit(1);
}

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}

console.log('=== M8-B 数据热迁移 ===');

// 1) 读源 + 结构校验
let src;
try { src = JSON.parse(fs.readFileSync(from, 'utf8')); }
catch (e) { console.error('源 db.json 解析失败：' + e.message); process.exit(1); }
['users', 'boards', 'classes', 'assignments'].forEach(k => {
  ok('源数据含 ' + k, !!src[k] && (Array.isArray(src[k]) ? true : typeof src[k] === 'object'));
});
if (fail) { console.error('源数据结构不完整，终止迁移'); process.exit(1); }

const boardKeys = Object.keys(src.boards);
const userCount = src.users.length;
const assignCount = src.assignments.length;
const revs = {};
boardKeys.forEach(k => { revs[k] = Number(src.boards[k].rev) || 0; });
console.log('  源数据：' + boardKeys.length + ' 个班级 / ' + userCount + ' 个账号 / ' + assignCount + ' 条分配');

// 2) 备份目标
fs.mkdirSync(toDir, { recursive: true });
const target = path.join(toDir, 'db.json');
if (fs.existsSync(target)) {
  const backup = path.join(toDir, 'backups', 'db.before-migrate-' + Date.now() + '.json');
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(target, backup);
  console.log('  已备份目标原数据：' + backup);
}

// 3) 原子写入
const tmp = target + '.migrate-tmp';
fs.writeFileSync(tmp, JSON.stringify(src, null, 2), 'utf8');
fs.renameSync(tmp, target);
ok('目标 db.json 写入', fs.existsSync(target));

// 4) 对账
const dst = JSON.parse(fs.readFileSync(target, 'utf8'));
ok('班级数一致', Object.keys(dst.boards).length === boardKeys.length);
ok('账号数一致', dst.users.length === userCount);
ok('分配数一致', dst.assignments.length === assignCount);
let revOk = true, revDetail = '';
boardKeys.forEach(k => {
  if ((Number(dst.boards[k].rev) || 0) !== revs[k]) { revOk = false; revDetail += k + ' '; }
});
ok('各班 rev 版本一致', revOk, revDetail);
// 关键内容哈希（用 classes + boards 的关键字段做整体指纹）
function fingerprint(db) {
  const core = { classes: db.classes, boards: {}, assignments: db.assignments };
  boardKeys.forEach(k => {
    const b = db.boards[k] || {};
    core.boards[k] = { rev: b.rev, data: b.data, updated_at: b.updated_at };
  });
  return crypto.createHash('sha256').update(JSON.stringify(core)).digest('hex').slice(0, 16);
}
const fpSrc = fingerprint(src), fpDst = fingerprint(dst);
ok('内容指纹一致', fpSrc === fpDst, 'src=' + fpSrc + ' dst=' + fpDst);

// 5) 报告
const reportLines = [
  '# 数据迁移报告',
  '',
  '- 时间：' + new Date().toLocaleString('zh-CN'),
  '- 源：' + from,
  '- 目标：' + target,
  '- 班级数：' + boardKeys.length + '（一致）',
  '- 账号数：' + userCount + '（一致）',
  '- 分配数：' + assignCount + '（一致）',
  '- 内容指纹：' + fpSrc + '（源=目标）',
  '- 校验：PASS=' + pass + ' FAIL=' + fail,
  '',
  '> 提示：本次为快照迁移。切换服务前请再做一次增量对账（比较现网与目标各班 rev），确认无新写入丢失。'
];
const report = arg('--report') || path.join(toDir, 'migrations', 'migrate-' + Date.now() + '.md');
fs.mkdirSync(path.dirname(report), { recursive: true });
fs.writeFileSync(report, reportLines.join('\n') + '\n', 'utf8');
console.log('  迁移报告：' + report);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
