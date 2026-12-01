/* 班务大屏集中版 · 数据备份与恢复（零依赖，可独立单测）
 * 职责：变更前自动备份、定时备份、一键恢复、保留份数上限。
 * 设计原则：
 *   - 备份用「复制 + 校验」，不移动原文件，失败绝不破坏 db.json；
 *   - 恢复前先给当前 db 做一次快照，避免恢复操作本身不可逆；
 *   - 只认 data/backups/ 下符合命名规则的备份，拒绝路径穿越。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const BACKUP_DIR_NAME = 'backups';
const PREFIX = 'db.';
const SUFFIX = '.json';
const KEEP = 20;

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
    '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function safeTag(tag) {
  return String(tag || 'op').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
}

function backupDir(dataDir) {
  return path.join(dataDir, BACKUP_DIR_NAME);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// 复制 db.json 到 backups/，返回备份文件名；失败返回 null（不抛错，避免中断业务）
function backupDb(dataDir, tag, opts) {
  const options = opts || {};
  const dbFile = path.join(dataDir, 'db.json');
  if (!fs.existsSync(dbFile)) return null;
    const dir = backupDir(dataDir);
    try {
      ensureDir(dir);
      // 同一秒内多次备份要递增序号，否则文件名相同会互相覆盖（单测已复现）
      const base = PREFIX + stamp() + '.' + safeTag(tag);
      let name = base + SUFFIX;
      let seq = 1;
      while (fs.existsSync(path.join(dir, name))) {
        name = base + '-' + (seq++) + SUFFIX;
      }
      const dest = path.join(dir, name);
      fs.copyFileSync(dbFile, dest);
    // 校验：备份文件大小必须与原文件一致，否则视为失败并删除残片
    if (fs.statSync(dest).size !== fs.statSync(dbFile).size) {
      try { fs.unlinkSync(dest); } catch (e) {}
      return null;
    }
    prune(dataDir, options.keep || KEEP);
    return name;
  } catch (e) {
    return null;
  }
}

// 保留最近 N 份，超出按文件名（含时间戳，字典序即时间序）从旧到新删
function prune(dataDir, keep) {
  const dir = backupDir(dataDir);
  if (!fs.existsSync(dir)) return 0;
  const names = fs.readdirSync(dir)
    .filter(n => n.indexOf(PREFIX) === 0 && n.slice(-SUFFIX.length) === SUFFIX)
    .sort();
  let removed = 0;
  while (names.length > keep) {
    try { fs.unlinkSync(path.join(dir, names.shift())); removed++; } catch (e) { break; }
  }
  return removed;
}

function listBackups(dataDir) {
  const dir = backupDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(n => n.indexOf(PREFIX) === 0 && n.slice(-SUFFIX.length) === SUFFIX)
    .sort()
    .reverse()
    .map(n => {
      const st = fs.statSync(path.join(dir, n));
      return { name: n, size: st.size, mtime: st.mtime.toISOString() };
    });
}

// 校验备份名合法（防 ../ 穿越），返回绝对路径或 null
function resolveBackup(dataDir, name) {
  if (typeof name !== 'string') return null;
  if (!/^db\.\d{8}-\d{6}\.[a-zA-Z0-9_-]+\.json$/.test(name)) return null;
  const full = path.join(backupDir(dataDir), name);
  if (path.dirname(full) !== backupDir(dataDir)) return null;
  return fs.existsSync(full) ? full : null;
}

// 恢复：先把当前 db 备份为 before-restore-*，再覆盖；失败则返回错误，不动原文件
function restoreBackup(dataDir, name) {
  const src = resolveBackup(dataDir, name);
  if (!src) return { ok: false, error: '备份不存在或名称非法' };
  const dbFile = path.join(dataDir, 'db.json');
  try {
    // 解析 JSON 校验备份完整性，避免把坏文件写回
    JSON.parse(fs.readFileSync(src, 'utf8'));
  } catch (e) {
    return { ok: false, error: '备份文件内容损坏，拒绝恢复' };
  }
  const safety = backupDb(dataDir, 'before-restore');
  try {
    const tmp = dbFile + '.restore-tmp';
    fs.copyFileSync(src, tmp);
    fs.renameSync(tmp, dbFile);
    return { ok: true, restoredFrom: name, safetyBackup: safety };
  } catch (e) {
    return { ok: false, error: '恢复写入失败：' + e.message };
  }
}

// 定时备份：返回 timer 对象，便于测试时 clearInterval
function startSchedule(dataDir, intervalHours, logger) {
  const hours = Math.max(1, Number(intervalHours) || 6);
  const log = logger || function () {};
  const timer = setInterval(() => {
    const name = backupDb(dataDir, 'scheduled');
    log(name ? '[backup] 定时备份完成：' + name : '[backup] 定时备份失败');
  }, hours * 3600 * 1000);
  if (timer.unref) timer.unref();
  return { timer: timer, intervalHours: hours };
}

module.exports = {
  backupDb, listBackups, restoreBackup, resolveBackup, prune, startSchedule,
  _internal: { backupDir, safeTag, stamp, BACKUP_DIR_NAME, PREFIX, SUFFIX, KEEP }
};
