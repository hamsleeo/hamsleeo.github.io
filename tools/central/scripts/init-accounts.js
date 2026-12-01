/* 账号初始化工具（M8-B）
 * 用途：沿用现网 db.json 的账号名单，把弱密码重置为强随机初始密码，
 *       并导出「班级-账号-初始密码」清单供管理员单独下发。
 * 用法：
 *   node init-accounts.js --db <db.json路径> --out <清单输出路径> [--apply]
 *   不带 --apply 时只预览（dry-run），不改动 db.json。
 * 重要：本脚本会重写密码哈希，执行前请确保已有 db 备份（M8-A 提供）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('../ops/security.js');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}
const dbPath = arg('--db');
const outPath = arg('--out');
const apply = process.argv.indexOf('--apply') >= 0;

if (!dbPath || !fs.existsSync(dbPath)) {
  console.error('用法：node init-accounts.js --db <db.json> --out <清单.md> [--apply]');
  process.exit(1);
}

const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
db.users = db.users || [];
db.assignments = db.assignments || [];
db.classes = db.classes || [];

const classNames = {};
db.classes.forEach(c => { classNames[c.board_key] = c.class_name; });

const lines = [
  '# 班务大屏集中版 · 账号初始密码清单',
  '',
  '> 生成时间：' + new Date().toLocaleString('zh-CN'),
  '> .mode：' + (apply ? '已应用（密码已重置）' : '预览（未改动数据）'),
  '> 请单独下发各班，勿群发；首次登录后必须修改密码。',
  '',
  '| 姓名 | 手机号 | 角色 | 负责班级 | 初始密码 |',
  '| --- | --- | --- | --- | --- |'
];

let changed = 0;
db.users.forEach(u => {
  const classes = db.assignments.filter(a => a.userId === u.id).map(a => classNames[a.boardKey] || a.boardKey).join('、');
  let pwd = '（保持不变）';
  if (apply) {
    pwd = S.generateInitialPassword(u.phone);
    u.salt = crypto.randomBytes(16).toString('hex');
    u.passwordHash = crypto.scryptSync(pwd, u.salt, 64).toString('hex');
    u.mustChangePassword = true;
    changed++;
  }
  lines.push('| ' + String(u.displayName || '').replace(/\|/g, '') + ' | ' + u.phone +
    ' | ' + (u.role === 'admin' ? '管理员' : '班主任') + ' | ' + (classes || '—') + ' | ' + pwd + ' |');
});

lines.push('', '共 ' + db.users.length + ' 个账号' + (apply ? '，已重置 ' + changed + ' 个' : '（预览模式）') + '。');

if (apply) {
  // 写回前先备份
  const backup = dbPath + '.before-init-' + Date.now();
  fs.copyFileSync(dbPath, backup);
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');
  console.log('已重置 ' + changed + ' 个账号密码，原数据备份：' + backup);
}

if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
  console.log('账号清单已输出：' + outPath);
}
console.log(lines.slice(0, 8).join('\n'));
