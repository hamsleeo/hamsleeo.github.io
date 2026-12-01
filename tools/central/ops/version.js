/* 班务大屏集中版 · 版本契约与一致性校验（零依赖，可独立单测）
 * 第一版踩过的坑：部署包是旧 v11.59 副本，不含事件驱动，却当作新版本发出去。
 * 本模块把「代码版本」固化成 VERSION.json，并在构建/启动两处校验：
 *   - 构建时：VERSION.json 的 baseCommit 必须 == 当前 git HEAD（防止拿旧副本打包）；
 *   - 启动时：server 读取 VERSION.json，打印并校验 features 完整性（防止漏拷文件）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REQUIRED_FEATURES = [
  'versionContract',     // 版本契约 + 构建校验
  'autoBackup',          // 定时备份 + 变更前备份 + 一键恢复
  'taskScheduler',       // 计划任务 SYSTEM 免登录自启
  'tunnelGuardian',      // 隧道守护 HTTP2/IPv4 + 自愈
  'strongPassword',      // 强密码 + 登录锁定
  'localProxy',          // 极简本机代理注册/心跳/命令通道
  'controlledPowerOps',  // 关机/重启受控：角色与班级授权+原因+5分钟可取消+备份+审计
  'doubleConfirmPower',  // 关机/重启两道独立确认弹窗 + 服务端 confirmed2 校验
  'launcherGrid',        // 右下角常驻悬浮球 + 功能宫格（借鉴小橙看班）
  'adminCreatedAccounts',// 不开放自助注册，账号仅管理员后台新建并分发
  'opsCommandsAndReceipts', // 运维台常规命令入口 + 执行回执
  'adminResetPassword',  // 管理员重置班主任密码
  'settingsPinLock',     // 设置面板 PIN 锁
  'attendanceStats',     // 考勤统计报表
  'subjectTeacher',      // 科任老师仅管本科作业
  'mobileH5',            // 手机 H5 录入页
  'quoteLibrary',        // 教师寄语库（6类推荐+自定义，大屏共用）
  'launcherCustomize',   // 调用栏显示项与排序自定义
  'fileTransfer',        // 文件传输（中心上传→代理下载）
  'toolShortcuts',       // 可扩展工具调用入口
  'noBuiltinWallpapers', // 内置背景图已移除
  'trimmedModules',      // 5 个不做模块已删除入口
  'scheduleOcr'          // 后台拖入课表图片本地 OCR → 各班课务 → 大屏显示
];

function readVersion(root) {
  const file = path.join(root, 'VERSION.json');
  if (!fs.existsSync(file)) return { ok: false, error: '缺少 VERSION.json' };
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    // 结构校验：字段必须都声明（true=已完成，false=未完成）；阶段性开发允许 false
    const missing = REQUIRED_FEATURES.filter(f => !Object.prototype.hasOwnProperty.call(v.features || {}, f));
    if (missing.length) return { ok: false, error: '版本特性字段缺失：' + missing.join(','), version: v };
    if (!v.version || !v.baseCommit) return { ok: false, error: 'VERSION.json 缺少 version/baseCommit', version: v };
    return { ok: true, version: v };
  } catch (e) {
    return { ok: false, error: 'VERSION.json 解析失败：' + e.message };
  }
}

// 从 .git/HEAD 解析当前 commit（不依赖 git 命令，零依赖）
function currentCommit(root) {
  try {
    const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*(.+)$/.exec(head);
    if (!ref) return /^[0-9a-f]{40}$/i.test(head) ? head.slice(0, 7) : null;
    const refFile = path.join(root, '.git', ref[1]);
    if (!fs.existsSync(refFile)) return null;
    return fs.readFileSync(refFile, 'utf8').trim().slice(0, 7);
  } catch (e) {
    return null;
  }
}

// 构建校验：VERSION.baseCommit 必须等于当前 HEAD 前缀；如 requireComplete 则还要求全部特性已完成。
// 第一版事故复现：用旧副本打包时 baseCommit 与 HEAD 不符 → 这里会拒绝。
function verifyBuild(root, requireComplete) {
  const r = readVersion(root);
  if (!r.ok) return r;
  const head = currentCommit(root);
  if (!head) return { ok: false, error: '无法读取 git HEAD（源码目录不是 git 仓库）', version: r.version };
  const base = String(r.version.baseCommit).slice(0, 7);
  if (base.toLowerCase() !== head.toLowerCase()) {
    return {
      ok: false,
      error: '版本错配：VERSION.json.baseCommit=' + base + '，当前 HEAD=' + head + '。禁止用旧副本打包。',
      version: r.version, head: head
    };
  }
  if (requireComplete) {
    const pending = REQUIRED_FEATURES.filter(f => !r.version.features[f]);
    if (pending.length) return { ok: false, error: '版本未完成，禁止打包：' + pending.join(','), version: r.version, head: head };
  }
  return { ok: true, version: r.version, head: head };
}

// 文件内容校验和：构建后写入 manifest，解压后可核对文件是否被替换/漏拷
function fileDigest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
}

function buildManifest(root, files) {
  const out = {};
  files.forEach(f => {
    const full = path.join(root, f);
    if (fs.existsSync(full)) out[f] = fileDigest(full);
  });
  return out;
}

function verifyManifest(root, manifest) {
  const bad = [];
  Object.keys(manifest || {}).forEach(f => {
    const full = path.join(root, f);
    if (!fs.existsSync(full)) { bad.push(f + '(缺失)'); return; }
    if (fileDigest(full) !== manifest[f]) bad.push(f + '(校验和不一致)');
  });
  return { ok: bad.length === 0, bad };
}

module.exports = { REQUIRED_FEATURES, readVersion, currentCommit, verifyBuild, fileDigest, buildManifest, verifyManifest };
