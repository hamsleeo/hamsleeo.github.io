/* 构建前校验：复现第一版「旧副本打包」事故，防止版本错配重演。
 * 用法：node tools/central/scripts/verify-build.js [--complete]
 *   --complete 要求 VERSION.json.features 全部为 true（正式打包用）
 *   不带参数则只校验 commit 一致 + 文件清单（阶段开发用）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const V = require('../ops/version.js');

const root = path.resolve(__dirname, '..');        // tools/central（VERSION.json 所在）
const repoRoot = path.resolve(__dirname, '../../..'); // 仓库根（.git 所在）
const requireComplete = process.argv.indexOf('--complete') >= 0;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}

console.log('=== M8 构建校验 ===');

// 1) 版本契约结构
const vr = V.readVersion(root);
ok('VERSION.json 结构完整', vr.ok, vr.error);
if (vr.version) console.log('  版本: ' + vr.version.version + ' | 基线: ' + vr.version.baseCommit);

// 2) commit 一致性（第一版事故核心）：用仓库根读 .git
const head = V.currentCommit(repoRoot);
ok('可读取 git HEAD', !!head);
if (vr.ok && head) {
  const base = String(vr.version.baseCommit).slice(0, 7);
  ok('版本基线与当前 HEAD 一致', base.toLowerCase() === head.toLowerCase(),
    'baseCommit=' + base + ' HEAD=' + head);
  if (requireComplete) {
    const pending = V.REQUIRED_FEATURES.filter(f => !vr.version.features[f]);
    ok('全部特性已完成（正式打包）', pending.length === 0, pending.join(','));
  }
}

// 3) 关键文件存在
const files = [
  'VERSION.json', 'ops/backup.js', 'ops/version.js',
  'scripts/install-autostart.ps1', 'scripts/隧道守护.ps1',
  '../class-screen/local-server/server.js'
];
files.forEach(f => ok('关键文件 ' + f, fs.existsSync(path.join(root, f))));

// 4) server.js 必须含 M8 运维接口（防止漏拷旧版本）
const srv = path.join(root, '../class-screen/local-server/server.js');
if (fs.existsSync(srv)) {
  const src = fs.readFileSync(srv, 'utf8');
  ok('server 含运维开关', /CENTRAL_OPS/.test(src));
  ok('server 含备份接口', /\/api\/ops\/backup/.test(src));
  ok('server 含恢复接口', /\/api\/ops\/restore/.test(src));
}

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
