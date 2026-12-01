/* 8095 历史 e2e 的脱敏种子数据（一次性生成 data-test/db.json）
 * 用法：node seed-test.js
 * 仅供 e2e-m8a/m8a-admin/m8b/m8c 使用，不进交付包（build-package 会跳过 data-test）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const d = path.resolve(__dirname, '../data-test');
fs.mkdirSync(d, { recursive: true });
const hash = (pwd, salt) => crypto.scryptSync(pwd, salt, 64).toString('hex');
const teacherSalt = crypto.randomBytes(16).toString('hex');
const classes = ['class1', 'class2', 'class3'].map(k => ({ board_key: k, class_name: k }));
const boards = {};
classes.forEach(c => boards[c.board_key] = {
  data: { students: ['张三'], homework: [] }, updated_at: new Date().toISOString(), owner_name: 'system', rev: 1
});
const db = {
  users: [
    { id: 'u_admin', phone: '13900000001', displayName: '管理员', role: 'admin', blocked: false, salt: 'x', passwordHash: 'y' },
    { id: 'u_teacher', phone: '13700000001', displayName: '七1班主任', role: 'teacher', blocked: false,
      salt: teacherSalt, passwordHash: hash('Test@123456', teacherSalt) }
  ],
  classes, boards, blocklist: [], assignments: [],
  // 注意：m8c_test_token 只作 AGENT_TOKEN，绝不放进 sessions，否则会被当成登录态
  sessions: { m8a_admin_token_test: { userId: 'u_admin', expires: Date.now() + 86400000 } },
  opsAudit: [], createdAt: new Date().toISOString()
};
fs.writeFileSync(path.join(d, 'db.json'), JSON.stringify(db, null, 2));
console.log('种子已写入 ' + path.join(d, 'db.json'));
