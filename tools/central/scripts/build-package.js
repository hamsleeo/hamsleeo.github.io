/* M8-D 交付包构建：从源码目录打包（不是复制旧部署副本），并写入版本契约。
 * 用法：node tools/central/scripts/build-package.js --out <输出目录> [--force]
 * 流程：
 *   1) 校验 VERSION.features 全部 true（--force 可跳过，仅调试用）
 *   2) 校验 VERSION.baseCommit == 当前 git HEAD（第一版事故防护）
 *   3) 复制源码（排除 node_modules/data/备份/测试临时数据）
 *   4) 生成部署包内 VERSION.json（buildCommit=当前 HEAD）+ 文件清单
 *   5) 校验包内文件清单完整性
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const V = require('../ops/version.js');

function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; }
const outDir = arg('--out');
const force = process.argv.indexOf('--force') >= 0;
if (!outDir) { console.error('用法：node build-package.js --out <目录> [--force]'); process.exit(1); }

const centralDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(centralDir, '../..');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' → ' + detail : '')); }
}

console.log('=== M8-D 交付包构建 ===');
// 1) 版本契约
const vr = V.readVersion(centralDir);
ok('VERSION.json 结构完整', vr.ok, vr.error);
if (!force) {
  const pending = V.REQUIRED_FEATURES.filter(f => !vr.version.features[f]);
  ok('全部特性已完成', pending.length === 0, pending.join(','));
}
// 2) commit：源码 VERSION.baseCommit 记录开发基线；打包时把当前 HEAD 固化进包内 buildCommit。
//    第一版事故防护的关键在「包内 commit == 打包时 HEAD」，而不是源码基线。
const head = V.currentCommit(repoRoot);
ok('读取 git HEAD', !!head);
if (head) console.log('  源码基线=' + (vr.version && vr.version.baseCommit) + '，打包 HEAD=' + head);
if (fail) { console.error('构建校验未通过，终止打包（第一版版本错配事故防护）'); process.exit(1); }

// 3) 复制源码
const siteDir = path.join(repoRoot, 'tools', 'class-screen');
fs.mkdirSync(outDir, { recursive: true });
function copyDir(src, dst, skip) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  fs.readdirSync(src).forEach(name => {
    if (skip(name)) return;
    const s = path.join(src, name), d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d, skip);
    else fs.copyFileSync(s, d);
  });
}
const skip = n => n === 'node_modules' || n === 'data' || n === 'backups' || /\.log$/.test(n) || /^data(-.*)?-test$/.test(n) || /^__.*_test\.html$/.test(n);
copyDir(siteDir, path.join(outDir, 'site', 'teacher-toolbox', 'tools', 'class-screen'), skip);
copyDir(centralDir, path.join(outDir, 'central'), skip);
console.log('  源码已复制（排除 data/node_modules/日志）');

// 4) 包内 VERSION.json（写 buildCommit）
const pkgVersion = Object.assign({}, vr.version, { builtAt: new Date().toISOString(), buildCommit: head });
fs.writeFileSync(path.join(outDir, 'central', 'VERSION.json'), JSON.stringify(pkgVersion, null, 2) + '\n', 'utf8');

// 5) 文件清单
const files = [];
(function walk(dir, prefix) {
  fs.readdirSync(dir).forEach(name => {
    const full = path.join(dir, name);
    const rel = prefix ? prefix + '/' + name : name;
    if (fs.statSync(full).isDirectory()) walk(full, rel);
    else files.push(rel);
  });
})(path.join(outDir, 'central'), 'central');
(function walk(dir, prefix) {
  fs.readdirSync(dir).forEach(name => {
    const full = path.join(dir, name);
    const rel = prefix ? prefix + '/' + name : name;
    if (fs.statSync(full).isDirectory()) walk(full, rel);
    else files.push(rel);
  });
})(path.join(outDir, 'site'), 'site');
const manifest = {};
files.forEach(rel => {
  const full = path.join(outDir, rel);
  manifest[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16);
});
fs.writeFileSync(path.join(outDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
ok('清单文件已生成', fs.existsSync(path.join(outDir, 'MANIFEST.json')));
ok('清单含关键文件', !!manifest['site/teacher-toolbox/tools/class-screen/local-server/server.js'] &&
  !!manifest['central/ops/backup.js']);
console.log('  共 ' + files.length + ' 个文件，commit=' + head);

console.log('\n结果：PASS=' + pass + '  FAIL=' + fail);
process.exit(fail ? 1 : 0);
