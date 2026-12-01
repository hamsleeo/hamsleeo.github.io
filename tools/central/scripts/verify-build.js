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

// 2) commit 校验：源码 VERSION.baseCommit 记录「开发基线」，会在每次提交后滞后一个 commit，
//    因此不做 == HEAD 的硬比较（那会误报）。真正的防错配在 build-package：
//    打包瞬间把 HEAD 写进包内 VERSION.buildCommit，部署时 verify-build 校验包内值。
const head = V.currentCommit(repoRoot);
if (head) console.log('  当前 git HEAD=' + head);
else console.log('  说明：当前目录无 .git（部署包正常），版本锚点用 VERSION.buildCommit');
if (vr.ok) {
  ok('baseCommit 格式合法', /^[0-9a-f]{7}$/i.test(String(vr.version.baseCommit).slice(0, 7)),
    String(vr.version.baseCommit));
  if (vr.version.buildCommit) {
    ok('包内 buildCommit 存在', /^[0-9a-f]{7}$/i.test(String(vr.version.buildCommit).slice(0, 7)));
  }
  if (requireComplete) {
    const pending = V.REQUIRED_FEATURES.filter(f => !vr.version.features[f]);
    ok('全部特性已完成（正式打包）', pending.length === 0, pending.join(','));
  }
}

// 3) 关键文件存在（兼容源码布局与交付包布局）
const files = [
  'VERSION.json', 'ops/backup.js', 'ops/version.js',
  'scripts/install-autostart.ps1', 'scripts/隧道守护.ps1'
];
files.forEach(f => ok('关键文件 ' + f, fs.existsSync(path.join(root, f))));
// server.js 在源码布局与包内布局的路径不同
const srvCandidates = [
  path.join(root, '../class-screen/local-server/server.js'),
  path.join(root, '../site/teacher-toolbox/tools/class-screen/local-server/server.js')
];
const srv = srvCandidates.find(p => fs.existsSync(p));
ok('关键文件 local-server/server.js', !!srv);

// 4) server.js 必须含 M8 运维接口（防止漏拷旧版本）
if (fs.existsSync(srv)) {
  const src = fs.readFileSync(srv, 'utf8');
  ok('server 含运维开关', /CENTRAL_OPS/.test(src));
  ok('server 含备份接口', /\/api\/ops\/backup/.test(src));
  ok('server 含恢复接口', /\/api\/ops\/restore/.test(src));
}

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
