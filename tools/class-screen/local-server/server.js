/* 班务大屏 · 本地服务器
 * 零依赖 Node HTTP 服务：静态站点 + 本地账号/权限/班级数据 API
 * 数据持久化在 data/db.json（含密码哈希，勿提交到公开仓库）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../..');
// 数据目录可用环境变量覆盖（测试/迁移/多实例用），默认仍是本地 data/
const DATA_DIR = process.env.CENTRAL_DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed-main.json');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const SESSION_DAYS = 30;

/* ---------- M8-A 集中版运维增强（默认关闭，CENTRAL_OPS=1 启用）----------
   设计：不改原有业务逻辑，只在鉴权后追加 /api/ops/* 接口。
   原版大屏/管理端behavior 完全不变。 */
const CENTRAL_OPS = process.env.CENTRAL_OPS === '1';
// 源码布局在 tools/central；交付包布局在根目录 central。两者都要能运行。
const CENTRAL_ROOT = [path.resolve(__dirname, '../../central'), path.resolve(__dirname, '../../../../../central')]
  .filter(p => fs.existsSync(p))[0] || path.resolve(__dirname, '../../central');
const OPS_BACKUP = CENTRAL_OPS ? require(path.join(CENTRAL_ROOT, 'ops/backup.js')) : null;
const OPS_VERSION = CENTRAL_OPS ? require(path.join(CENTRAL_ROOT, 'ops/version.js')) : null;
const OPS_SECURITY = CENTRAL_OPS ? require(path.join(CENTRAL_ROOT, 'ops/security.js')) : null;
const OPS_AGENT = CENTRAL_OPS ? require(path.join(CENTRAL_ROOT, 'ops/agent.js')) : null;
// 代理统一 token（各班代理内置同一个；老师下发命令仍需登录态）
const AGENT_TOKEN = process.env.AGENT_TOKEN || '';
// M8-F 高危命令（关机/重启/取消）：默认关闭；开启后管理员可管全部，班主任凭班级分配仅可管本班。
const CENTRAL_HIGH_RISK = process.env.CENTRAL_HIGH_RISK === '1';
// 可选：仅用于审计标记，不再作为下发授权条件；跨班权限由 role=admin 决定。
const ROOT_ADMIN_PHONE = String(process.env.CENTRAL_ROOT_ADMIN || '').trim();
const AGENT_HUB = CENTRAL_OPS ? new OPS_AGENT.AgentHub({ highRiskEnabled: CENTRAL_HIGH_RISK }) : null;
function maskPhone(v) {
  const s = String(v || '');
  return s.length >= 7 ? s.slice(0, 3) + '****' + s.slice(-4) : (s ? '已配置' : '');
}
// M8-B：登录失败锁定器。锁定状态同时持久化到 db.loginGuards，重启不丢失。
const LOGIN_GUARD = CENTRAL_OPS ? new OPS_SECURITY.LoginGuard({
  threshold: Number(process.env.LOGIN_LOCK_THRESHOLD || 5),
  lockMs: Number(process.env.LOGIN_LOCK_MINUTES || 15) * 60000
}) : null;
const BACKUP_INTERVAL_H = Number(process.env.BACKUP_INTERVAL_H || 6);
// E 文件传输：中心文件库存放在数据目录下 files/，清单存 db.files
const FILES_DIR = path.join(DATA_DIR, 'files');
if (CENTRAL_OPS) {
  OPS_BACKUP.startSchedule(DATA_DIR, BACKUP_INTERVAL_H, msg => console.log('[central] ' + msg));
  console.log('[central] 运维增强已启用：版本 ' + (OPS_VERSION.readVersion(CENTRAL_ROOT).version || {}).version +
    '，备份间隔 ' + BACKUP_INTERVAL_H + ' 小时');
  console.log('[central] 高危命令（关机/重启/取消）：' +
    (CENTRAL_HIGH_RISK
      ? '已启用（管理员可管全部，班主任仅本班' + (ROOT_ADMIN_PHONE ? '，标记总管理员 ' + maskPhone(ROOT_ADMIN_PHONE) : '') + '）'
      : '未启用') + '（固定 5 分钟倒计时）');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const CLASS_NAMES = {
  main: '915班',
  class1: '七年级（1）班',
  class2: '七年级（2）班',
  class3: '八年级（1）班',
  class4: '八年级（2）班',
  class5: '八年级（3）班',
  class6: '九年级（1）班',
  class7: '九年级（2）班',
  class8: '九年级（3）班'
};

function now() { return new Date().toISOString(); }
function uid(prefix) { return prefix + '_' + crypto.randomBytes(8).toString('hex'); }
function deepClone(o) { return JSON.parse(JSON.stringify(o)); }
// 数据版本号：班级数据每次变更都递增，大屏/壁纸据此判断是否真的需要刷新。
// 时间戳精度只有毫秒，同一毫秒内两次写入可能相同；单调递增整数更可靠。
function nextRev(row) { row.rev = (Number(row.rev) || 0) + 1; return row.rev; }

function loadSeed() {
  try {
    if (fs.existsSync(SEED_FILE)) return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  } catch (e) {
    console.error('[warn] 种子数据读取失败：' + e.message);
  }
  return null;
}

function blankState() {
  const seed = loadSeed();
  if (seed && typeof seed === 'object') {
    const s = deepClone(seed);
    ['students', 'groups', 'events', 'shoutHistory', 'models', 'fun', 'announcements', 'homework', 'schedule', 'duty', 'leaves']
      .forEach(k => { if (Array.isArray(s[k])) s[k] = []; });
    if (s.weeklySchedule) Object.keys(s.weeklySchedule).forEach(d => { s.weeklySchedule[d] = []; });
    if (s.attendance && typeof s.attendance === 'object') s.attendance = {};
    s.weekNet = [0, 0, 0, 0, 0, 0, 0];
    s.shout = null;
    s.layoutVersion = 0;
    return s;
  }
  return { className: '班级班务大屏', students: [], weeklySchedule: {}, shout: null, layoutVersion: 0 };
}

function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db.users = db.users || [];
    db.sessions = db.sessions || {};
    db.classes = db.classes || [];
    db.boards = db.boards || {};
    db.assignments = db.assignments || [];
    db.blocklist = db.blocklist || [];
    // 升级兼容：老版本数据没有 rev 字段，统一补 0，保证大屏版本号探测类型一致（整数）
    let patched = false;
    Object.keys(db.boards).forEach(k => {
      if (db.boards[k] && !Number.isInteger(db.boards[k].rev)) { db.boards[k].rev = 0; patched = true; }
    });
    if (patched) saveDb(db);
    return db;
  }
  const db = {
    users: [], sessions: {}, classes: [], boards: {}, assignments: [], blocklist: [],
    createdAt: now()
  };
  Object.keys(CLASS_NAMES).forEach(key => {
    db.classes.push({ board_key: key, class_name: CLASS_NAMES[key] });
    db.boards[key] = {
      data: key === 'main' && loadSeed() ? loadSeed() : blankState(),
      updated_at: now(),
      owner_name: '系统初始化',
      rev: 0
    };
  });
  saveDb(db);
  return db;
}

let db = initDb();

function saveDb(next) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

// M8-A：变更前自动备份（节流：同一分钟内只备份一次，避免登录/会话写入刷屏）
let lastChangeBackup = 0;
function backupBeforeChange(tag) {
  if (!CENTRAL_OPS || !OPS_BACKUP) return;
  const t = Date.now();
  if (t - lastChangeBackup < 60000) return;
  lastChangeBackup = t;
  OPS_BACKUP.backupDb(DATA_DIR, tag || 'before-change');
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function makeUser(phone, password, role, displayName) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: uid('u'), phone: phone, salt: salt, passwordHash: hashPassword(password, salt),
    displayName: displayName || phone, role: role || 'teacher',
    createdAt: now(), blocked: false
  };
}
function publicUser(u) {
  return { user_id: u.id, role: u.role, display_name: u.displayName, phone: u.phone, created_at: u.createdAt };
}
// E6 科任老师：assignments 可用 { userId, boardKey, subjects:['语文',...] } 限定学科。
// 没有 subjects 字段（或空数组）表示不限制学科（班主任/管理员）。
function subjectsOf(u, key) {
  if (u.role === 'admin' || u.role === 'teacher') return null; // null = 不限制
  const a = db.assignments.find(x => x.userId === u.id && (key == null || x.boardKey === key));
  const list = a && Array.isArray(a.subjects) ? a.subjects : (Array.isArray(u.subjects) ? u.subjects : null);
  return list && list.length ? list : null;
}
function canEditSubject(u, key, subject) {
  const allow = subjectsOf(u, key);
  if (!allow) return true;
  return allow.indexOf(String(subject || '').trim()) >= 0;
}
function classesOf(u) {
  if (u.role === 'admin') return db.classes.map(c => c.board_key);
  return db.assignments.filter(a => a.userId === u.id).map(a => a.boardKey);
}
// M8-F：管理员可控制全部班级；班主任凭 assignments 仅控制本班。
function canControlClass(u, key) {
  if (!u || u.blocked) return false;
  return classesOf(u).indexOf(key) >= 0;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
function fail(res, status, message) { sendJson(res, status, { error: message }); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 8 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function currentUser(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  const s = db.sessions[m[1]];
  if (!s || s.expires < Date.now()) return null;
  return db.users.find(u => u.id === s.userId) || null;
}
function requireUser(req, res) {
  const u = currentUser(req);
  if (!u) { fail(res, 401, '请先登录'); return null; }
  if (u.blocked) { fail(res, 403, '该账号已被停用'); return null; }
  return u;
}
function requireAdmin(req, res) {
  const u = requireUser(req, res);
  if (!u) return null;
  if (u.role !== 'admin') { fail(res, 403, '需要管理员权限'); return null; }
  return u;
}
function canEditBoard(u, key) {
  return u.role === 'admin' || db.assignments.some(a => a.userId === u.id && a.boardKey === key);
}
function createSession(u) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = { userId: u.id, expires: Date.now() + SESSION_DAYS * 86400000 };
  saveDb(db);
  return token;
}

async function handleApi(req, res, urlObj) {
  const p = urlObj.pathname;
  const method = req.method;

  if (p === '/api/health' && method === 'GET') {
    const info = { ok: true, mode: 'local', time: now() };
    if (CENTRAL_OPS) {
      const vr = OPS_VERSION.readVersion(CENTRAL_ROOT);
      info.central = true;
      info.version = vr.ok ? vr.version.version : 'unknown';
      // 按 Host 头分班（M8-D 预置）：cN.smartlearner.top → classN
      const host = String(req.headers.host || '').toLowerCase().split(':')[0];
      const cm = /^c([1-8])\.smartlearner\.top$/.exec(host);
      if (cm) info.boardHint = 'class' + cm[1];
    }
    return sendJson(res, 200, info);
  }

  /* ---------- 运维接口：备份/恢复限管理员；版本/高危配置/审计班主任可读 ---------- */
  if (CENTRAL_OPS && p.indexOf('/api/ops/') === 0) {
    const readOnly = p === '/api/ops/version' || p === '/api/ops/highrisk' || p === '/api/ops/audit';
    const operator = readOnly ? requireUser(req, res) : requireAdmin(req, res);
    if (!operator) return;

    if (p === '/api/ops/version' && method === 'GET') {
      const vr = OPS_VERSION.readVersion(CENTRAL_ROOT);
      return sendJson(res, 200, { ok: vr.ok, version: vr.version || null, error: vr.error || null });
    }
    // M8-F：运维台据此决定按钮状态；scope=all（管理员）/own（班主任仅本班）
    if (p === '/api/ops/highrisk' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        enabled: CENTRAL_HIGH_RISK,
        scope: operator.role === 'admin' ? 'all' : 'own',
        rootAdminConfigured: !!ROOT_ADMIN_PHONE,
        rootAdminPhoneMasked: maskPhone(ROOT_ADMIN_PHONE),
        commands: Object.keys(OPS_AGENT.POWER_COMMANDS).concat(['cancelShutdown']),
        countdownSec: OPS_AGENT.HIGH_RISK_COUNTDOWN_SEC
      });
    }
    // M8-F：班主任只能看到本班的高危审计；管理员看全部
    if (p === '/api/ops/audit' && method === 'GET') {
      const all = db.opsAudit || [];
      const list = operator.role === 'admin' ? all : all.filter(a => canControlClass(operator, a.key));
      return sendJson(res, 200, { ok: true, audit: list.slice(-200).reverse() });
    }
    if (p === '/api/ops/backups' && method === 'GET') {
      return sendJson(res, 200, { ok: true, backups: OPS_BACKUP.listBackups(DATA_DIR) });
    }
    if (p === '/api/ops/backup' && method === 'POST') {
      const body = await readBody(req);
      if (body.confirmed !== true) return fail(res, 400, '需要二次确认');
      const name = OPS_BACKUP.backupDb(DATA_DIR, String(body.tag || 'manual-' + (operator.displayName || 'admin')));
      return name ? sendJson(res, 200, { ok: true, name: name }) : fail(res, 500, '备份失败，请检查磁盘空间与权限');
    }
    if (p === '/api/ops/restore' && method === 'POST') {
      const body = await readBody(req);
      if (body.confirmed !== true) return fail(res, 400, '需要二次确认（恢复会覆盖当前数据）');
      const result = OPS_BACKUP.restoreBackup(DATA_DIR, String(body.name || ''));
      if (!result.ok) return fail(res, 400, result.error);
      // 恢复 db.json 后必须重载内存中的 db，否则内存与磁盘不一致
      db = initDb();
      return sendJson(res, 200, Object.assign({ ok: true }, result));
    }
  }

  /* ---------- M8-C 极简代理通道 ---------- */
  if (CENTRAL_OPS && p.indexOf('/api/agent/') === 0) {
    // 代理侧接口：用 AGENT_TOKEN 鉴权（未配置则拒绝）
    const agentAuth = function () {
      const h = req.headers.authorization || '';
      return AGENT_TOKEN && (/^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '') : '') === AGENT_TOKEN;
    };
    if (p === '/api/agent/register' && method === 'POST') {
      if (!agentAuth()) return fail(res, 401, '代理令牌无效');
      const body = await readBody(req);
      const key = String(body.key || '').trim();
      if (!db.classes.some(c => c.board_key === key)) return fail(res, 400, '班级不存在');
      const a = AGENT_HUB.register(key, String(body.version || ''));
      return sendJson(res, 200, { ok: true, agent: a });
    }
    if (p === '/api/agent/heartbeat' && method === 'POST') {
      if (!agentAuth()) return fail(res, 401, '代理令牌无效');
      const body = await readBody(req);
      AGENT_HUB.heartbeat(String(body.key || ''));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/agent/poll' && method === 'GET') {
      if (!agentAuth()) return fail(res, 401, '代理令牌无效');
      const key = String(urlObj.searchParams.get('key') || '');
      AGENT_HUB.heartbeat(key);
      return sendJson(res, 200, { ok: true, commands: AGENT_HUB.poll(key) });
    }
    if (p === '/api/agent/result' && method === 'POST') {
      if (!agentAuth()) return fail(res, 401, '代理令牌无效');
      const body = await readBody(req);
      const id = String(body.id || '');
      const c = AGENT_HUB.commands.find(x => x.id === id);
      const r = AGENT_HUB.result(id, body.result || {});
      // E3：把执行回执持久化到 db.commandReceipts（最近 100 条），服务重启后仍可查看
      if (r.ok && c) {
        db.commandReceipts = db.commandReceipts || [];
        db.commandReceipts.push({ id: id, key: c.key, cmd: c.cmd, result: body.result || {},
          at: now(), by: c.from });
        if (db.commandReceipts.length > 100) db.commandReceipts = db.commandReceipts.slice(-100);
        saveDb(db);
      }
      // M8-E：高危命令的回传也落盘，重启服务后可追溯
      if (r.ok && c && OPS_AGENT.isHighRisk(c.cmd)) {
        db.opsAudit = db.opsAudit || [];
        db.opsAudit.push({ at: Date.now(), action: 'high-risk-result', key: c.key,
          cmd: c.cmd, result: body.result || {}, commandId: id, from: 'agent' });
        saveDb(db);
      }
      return r.ok ? sendJson(res, 200, r) : fail(res, 400, r.error);
    }
    // 老师侧接口：管理员可下发全部班级；班主任凭 assignments 仅可下发本班
    if (p === '/api/agent/command' && method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readBody(req);
      if (body.confirmed !== true) return fail(res, 400, '需要二次确认');
      const key = String(body.key || '').trim();
      if (!db.classes.some(c => c.board_key === key)) return fail(res, 400, '班级不存在');
      if (!canControlClass(user, key)) return fail(res, 403, '只能控制本班，或需要管理员权限');
      const cmd = String(body.cmd || '');
      const high = OPS_AGENT.isHighRisk(cmd);
      const ctx = { rootAdminName: user.displayName || user.phone, operatorRole: user.role };

      if (high) {
        if (!CENTRAL_HIGH_RISK) return fail(res, 403, '高危命令未启用：需设置 CENTRAL_HIGH_RISK=1');
        // M8-H：两道独立确认弹窗，服务端必须同时收到两个确认标志与口令，防止绕过前端误触
        if (body.confirmed2 !== true) return fail(res, 400, '缺少第二道确认，请完成最终确认弹窗');
        if (String((body.params || {}).ack2 || '') !== '确认执行') return fail(res, 400, '第二道确认口令不正确');
        // 已通过 canControlClass：管理员可跨班，班主任仅本班，故授权成立
        ctx.authorized = true;
        ctx.doubleConfirmed = true;
        ctx.rootAdmin = user.role === 'admin'; // 兼容旧审计字段
        if (OPS_AGENT.POWER_COMMANDS[cmd]) {
          // 执行前给中心数据做快照：命令被代理取走前完成，失败则整个下发撤销
          const backup = OPS_BACKUP.backupDb(DATA_DIR, 'before-' + cmd + '-' + key);
          if (!backup) return fail(res, 500, '执行前备份失败，已取消高危命令');
          ctx.backup = backup;
        }
      }

      const r = AGENT_HUB.issue(key, cmd, body.params || {}, ctx.rootAdminName, true, ctx);
      if (r.ok) {
        db.opsAudit = db.opsAudit || [];
        db.opsAudit.push({ at: Date.now(), action: high ? 'high-risk-issue' : 'issue',
          key: key, cmd: cmd, from: ctx.rootAdminName, phone: user.phone,
          role: user.role, authorizedBy: user.role === 'admin' ? '管理员' : '本班班主任',
          doubleConfirmed: high ? true : null,
          reason: high ? String((body.params || {}).reason || '').trim() : null,
          backup: ctx.backup || null, commandId: r.id });
        saveDb(db);
      }
      return r.ok ? sendJson(res, 200, r) : fail(res, 400, r.error);
    }
    if (p === '/api/agent/agents' && method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      const list = AGENT_HUB.list().filter(a => canControlClass(user, a.key));
      return sendJson(res, 200, { ok: true, agents: list });
    }
    if (p === '/api/agent/status' && method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      const st = AGENT_HUB.status(String(urlObj.searchParams.get('id') || ''));
      if (!st || !canControlClass(user, st.key)) return fail(res, 404, '命令不存在或无权查看');
      return sendJson(res, 200, Object.assign({ ok: true }, st));
    }
    // E3：命令列表（含执行回执）。班主任仅本班；管理员可看全部或按 ?key= 过滤。
    if (p === '/api/agent/commands' && method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      const filter = String(urlObj.searchParams.get('key') || '');
      const receipts = {};
      (db.commandReceipts || []).forEach(r => { receipts[r.id] = r; });
      const byId = {};
      const list = AGENT_HUB.commands
        .filter(c => canControlClass(user, c.key) && (!filter || c.key === filter))
        .slice(-50).reverse()
        .map(c => { byId[c.id] = 1; return c; })
        .map(c => {
          const saved = receipts[c.id];
          return { id: c.id, key: c.key, cmd: c.cmd,
            status: c.status === 'done' || saved ? 'done' : c.status,
            result: c.result || (saved && saved.result) || null,
            persisted: !c.result && !!saved,
            risk: c.risk || 'normal', createdAt: new Date(c.createdAt).toISOString(),
            doneAt: c.doneAt ? new Date(c.doneAt).toISOString() : (saved && saved.at) || null };
        });
      // 服务重启后内存命令丢失，但持久回执仍可展示（不带下发人审计明细）
      (db.commandReceipts || []).slice().reverse().forEach(r => {
        if (byId[r.id] || !canControlClass(user, r.key) || (filter && r.key !== filter)) return;
        list.push({ id: r.id, key: r.key, cmd: r.cmd, status: 'done', result: r.result,
          persisted: true, risk: 'normal', createdAt: r.at, doneAt: r.at });
      });
      return sendJson(res, 200, { ok: true, commands: list.slice(0, 50) });
    }
  }

  /* ---------- 文件传输（集中版）：管理员/班主任上传 → 下发到班级一体机代理 ----------
     文件以二进制落盘在 data/files/，清单存 db.files；下载接口给代理令牌鉴权。 */
  if (CENTRAL_OPS && p.indexOf('/api/files') === 0) {
    // 代理下载：Bearer AGENT_TOKEN；只要知道 fileId 就能取（fileId 为随机串）
    if (p === '/api/files/download' && method === 'GET') {
      const h = req.headers.authorization || '';
      const t = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '') : '';
      if (!AGENT_TOKEN || t !== AGENT_TOKEN) return fail(res, 401, '代理令牌无效');
      const id = String(urlObj.searchParams.get('id') || '');
      const meta = (db.files || []).find(f => f.id === id);
      if (!meta) return fail(res, 404, '文件不存在');
      const fp = path.join(FILES_DIR, meta.stored);
      if (!fs.existsSync(fp)) return fail(res, 404, '文件已丢失');
      const st = fs.statSync(fp);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream',
        'Content-Length': st.size, 'X-File-Name': encodeURIComponent(meta.name) });
      return fs.createReadStream(fp).pipe(res);
    }
    // 老师侧接口需登录
    const user = requireUser(req, res);
    if (!user) return;
    if (p === '/api/files' && method === 'GET') {
      const all = (db.files || []).slice().reverse();
      const list = user.role === 'admin' ? all : all.filter(f => f.fromPhone === user.phone);
      return sendJson(res, 200, { ok: true, files: list.map(f => Object.assign({}, f, { downloadUrl: null })) });
    }
    if (p === '/api/files/upload' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 120);
      const data = String(body.data || ''); // base64
      if (!name) return fail(res, 400, '请提供文件名');
      if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 12 * 1024 * 1024) {
        return fail(res, 400, '文件内容无效或超过 9 MB 上限');
      }
      const buf = Buffer.from(data, 'base64');
      if (!buf.length) return fail(res, 400, '文件为空');
      fs.mkdirSync(FILES_DIR, { recursive: true });
      const id = 'file_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
      const stored = id + '.bin';
      fs.writeFileSync(path.join(FILES_DIR, stored), buf);
      db.files = db.files || [];
      db.files.push({ id: id, name: name, stored: stored, size: buf.length,
        at: now(), from: user.displayName || user.phone, fromPhone: user.phone });
      saveDb(db);
      return sendJson(res, 200, { ok: true, id: id, name: name, size: buf.length });
    }
    // 下发到某班代理（写入命令队列，由目标代理下载）
    if (p === '/api/files/send' && method === 'POST') {
      const body = await readBody(req);
      const id = String(body.id || '');
      const key = String(body.key || '');
      const targetDir = String(body.targetDir || 'C:\\班务大屏文件').slice(0, 200);
      if (!db.classes.some(c => c.board_key === key)) return fail(res, 400, '班级不存在');
      if (!canControlClass(user, key)) return fail(res, 403, '只能下发到本班，或需要管理员权限');
      const meta = (db.files || []).find(f => f.id === id);
      if (!meta) return fail(res, 404, '文件不存在');
      // 仅本人上传的文件可下发（管理员可下发全部）
      if (user.role !== 'admin' && meta.fromPhone !== user.phone) return fail(res, 403, '只能下发自己上传的文件');
      const r = AGENT_HUB.issue(key, 'transferFile', {
        fileId: id, fileName: meta.name, targetDir: targetDir, size: meta.size
      }, user.displayName || user.phone, true, { operatorRole: user.role });
      if (!r.ok) return fail(res, 400, r.error);
      db.opsAudit = db.opsAudit || [];
      db.opsAudit.push({ at: now(), action: 'file-send', key: key, file: meta.name,
        by: user.displayName || user.phone, role: user.role, commandId: r.id });
      saveDb(db);
      return sendJson(res, 200, Object.assign({ ok: true, file: meta.name, key: key }, r));
    }
    // 删除文件（仅本人或管理员）
    if (p === '/api/files/delete' && method === 'POST') {
      const body = await readBody(req);
      const id = String(body.id || '');
      const meta = (db.files || []).find(f => f.id === id);
      if (!meta) return fail(res, 404, '文件不存在');
      if (user.role !== 'admin' && meta.fromPhone !== user.phone) return fail(res, 403, '无权删除');
      const fp = path.join(FILES_DIR, meta.stored);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      db.files = (db.files || []).filter(f => f.id !== id);
      saveDb(db);
      return sendJson(res, 200, { ok: true });
    }
  }

  /* ---------- 数据版本号：极轻量探测，供大屏/壁纸判断是否要刷新 ----------
     只返回数字 rev，不携带整份班级数据；大屏每几秒探测一次也几乎零开销。 */
  const revMatch = /^\/api\/rev\/([^/]+)$/.exec(p);
  if (revMatch && method === 'GET') {
    const key = decodeURIComponent(revMatch[1]);
    const row = db.boards[key];
    return sendJson(res, 200, { key: key, rev: row ? (Number(row.rev) || 0) : 0 });
  }

  /* ---------- 登录 ---------- */
  if (p === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const phone = String(body.phone || '').replace(/\D/g, '');
    const password = String(body.password || '');
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '请输入正确的 11 位手机号');
    if (password.length < 6) return fail(res, 400, '密码至少 6 位');

    // M8-B：登录失败锁定检查（集中版启用）
    const clientIp = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
    if (LOGIN_GUARD) {
      const g = LOGIN_GUARD.check(phone, clientIp);
      if (!g.ok) {
        const mins = Math.ceil(g.remainMs / 60000);
        return fail(res, 429, '登录失败次数过多，账号已锁定，请 ' + mins + ' 分钟后再试');
      }
    }

    let u = db.users.find(x => x.phone === phone);
    if (!u) {
      // M8-B 集中版：关闭「首个登录自动成管理员 / 任意手机号自动注册」，防止任何人注册进系统
      if (CENTRAL_OPS) {
        if (LOGIN_GUARD) {
          const f = LOGIN_GUARD.fail(phone, clientIp);
          if (f.locked) return fail(res, 429, '登录失败次数过多，账号已锁定，请 15 分钟后再试');
        }
        return fail(res, 401, '手机号或密码错误');
      }
      if (db.blocklist.some(b => b.phone === phone)) return fail(res, 403, '该账号已被停用，请联系管理员恢复');
      const role = db.users.length === 0 ? 'admin' : 'teacher';
      u = makeUser(phone, password, role, phone);
      db.users.push(u);
      saveDb(db);
      console.log('[auth] 新用户注册：' + phone + ' → ' + role);
    } else {
      if (u.blocked) return fail(res, 403, '该账号已被停用，请联系管理员恢复');
      if (hashPassword(password, u.salt) !== u.passwordHash) {
        if (LOGIN_GUARD) {
          const f = LOGIN_GUARD.fail(phone, clientIp);
          // 触发锁定的这一次也直接返回 429，不再泄露「密码错误」
          if (f.locked) return fail(res, 429, '登录失败次数过多，账号已锁定，请 15 分钟后再试');
        }
        return fail(res, 401, '手机号或密码错误');
      }
    }
    if (LOGIN_GUARD) LOGIN_GUARD.success(phone, clientIp);
    const token = createSession(u);
    return sendJson(res, 200, {
      access_token: token,
      user: { id: u.id, phone: u.phone, name: u.displayName }
    });
  }

  if (p === '/api/auth/session' && method === 'GET') {
    const u = requireUser(req, res);
    if (!u) return;
    return sendJson(res, 200, { user: { id: u.id, phone: u.phone, name: u.displayName, role: u.role } });
  }

  if (p === '/api/auth/logout' && method === 'POST') {
    const h = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(h);
    if (m && db.sessions[m[1]]) { delete db.sessions[m[1]]; saveDb(db); }
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/auth/change-password' && method === 'POST') {
    const u = requireUser(req, res);
    if (!u) return;
    const body = await readBody(req);
    const oldPwd = String(body.oldPassword || '');
    const newPwd = String(body.newPassword || '');
    if (CENTRAL_OPS) {
      const strong = OPS_SECURITY.validatePassword(newPwd);
      if (!strong.ok) return fail(res, 400, strong.error);
    } else if (newPwd.length < 6) {
      return fail(res, 400, '新密码至少 6 位');
    }
    if (hashPassword(oldPwd, u.salt) !== u.passwordHash) return fail(res, 400, '原密码错误');
    u.salt = crypto.randomBytes(16).toString('hex');
    u.passwordHash = hashPassword(newPwd, u.salt);
    saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  /* ---------- 班级 ---------- */
  if (p === '/api/classes' && method === 'GET') {
    if (!requireUser(req, res)) return;
    return sendJson(res, 200, db.classes.slice().sort((a, b) => a.board_key.localeCompare(b.board_key)));
  }

  if (p === '/api/classes' && method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const body = await readBody(req);
    const key = String(body.key || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(key)) return fail(res, 400, '班级代码需 2-32 位字母、数字、下划线或短横线');
    if (db.classes.some(c => c.board_key === key)) return fail(res, 400, '该班级代码已存在');
    const cls = { board_key: key, class_name: String(body.className || key).slice(0, 40) };
    db.classes.push(cls);
    db.boards[key] = { data: blankState(), updated_at: now(), owner_name: '系统初始化', rev: 0 };
    saveDb(db);
    return sendJson(res, 200, cls);
  }

  const boardMatch = /^\/api\/boards\/([^/]+)$/.exec(p);
  if (boardMatch) {
    const key = decodeURIComponent(boardMatch[1]);
    if (method === 'GET') {
      const row = db.boards[key];
      if (!row || !row.data || !Object.keys(row.data).length) return fail(res, 404, '暂无数据');
      return sendJson(res, 200, row);
    }
    if (method === 'PUT') {
      const u = requireUser(req, res);
      if (!u) return;
      if (!canEditBoard(u, key)) return fail(res, 403, '没有权限修改本班数据，请联系管理员分配班级');
      const body = await readBody(req);
      if (!body.data || typeof body.data !== 'object') return fail(res, 400, '数据格式错误');
      const row = db.boards[key] || { data: {}, updated_at: now(), owner_name: '' };
      // E6 科任老师：整包 PUT 时只放行所教学科的作业/消消乐，其余字段保持原值，
      // 防止科任越权改积分、名单、课表等全局数据。
      if (subjectsOf(u, key)) {
        const merged = deepClone(row.data || {});
        ['homework', 'fun'].forEach(field => {
          if (Array.isArray(body.data[field])) {
            const keep = body.data[field].filter(x => canEditSubject(u, key, x && x.subject));
            const rest = Array.isArray(merged[field]) ? merged[field].filter(x => !canEditSubject(u, key, x && x.subject)) : [];
            merged[field] = rest.concat(keep);
          }
        });
        body.data = merged;
      }
      // E5：PIN 由专用接口维护，整包 PUT 不得抹掉或绕过。
      if (row.data && row.data.settingsPin) body.data.settingsPin = row.data.settingsPin;
      backupBeforeChange('before-board-' + key);
      row.data = body.data;
      row.updated_at = now();
      row.owner_name = u.displayName || u.phone;
      nextRev(row);
      db.boards[key] = row;
      saveDb(db);
      return sendJson(res, 200, row);
    }
  }

  /* ---------- 大屏端免密作业编辑 ----------
     仅供一体机大屏上的各科老师/课代表快速登记当日作业；
     只改 board.data.homework 一个字段，其他数据（积分/名单/课表等）一律不碰，
     因此无需登录、也不会放大权限面。字段做长度/条数上限防止误填刷屏。 */
  if (p === '/api/homework' && method === 'POST') {
    const body = await readBody(req);
    const key = decodeURIComponent(String(body.key || '').trim() || 'main');
    const hw = body.homework;
    if (!Array.isArray(hw) || hw.length > 30) return fail(res, 400, '作业格式错误或科目过多');
    // E6：带登录态时按学科过滤（科任老师仅能改所教学科）；无登录态保持大屏免密编辑。
    const actor = currentUser(req);
    const clean = [];
    for (const h of hw) {
      if (!h || typeof h !== 'object') continue;
      const subject = String(h.subject || '其他').trim().slice(0, 12) || '其他';
      if (actor && !canEditSubject(actor, key, subject)) continue;
      const items = Array.isArray(h.items) ? h.items.slice(0, 20).map(it => ({
        title: String((it && it.title) || '').trim().slice(0, 120),
        detail: String((it && it.detail) || '').trim().slice(0, 500)
      })).filter(it => it.title) : [];
      clean.push({ subject: subject, items: items });
    }
    const row = db.boards[key] || { data: {}, updated_at: now(), owner_name: '' };
    row.data = row.data || {};
    backupBeforeChange('before-homework-' + key);
    // E6：科任老师提交时，合并而非覆盖其他学科的作业
    if (actor && subjectsOf(actor, key)) {
      const others = Array.isArray(row.data.homework) ? row.data.homework.filter(x => !canEditSubject(actor, key, x && x.subject)) : [];
      row.data.homework = others.concat(clean);
    } else {
      row.data.homework = clean;
    }
    row.updated_at = now();
    row.owner_name = '大屏作业编辑';
    nextRev(row);
    db.boards[key] = row;
    saveDb(db);
    return sendJson(res, 200, { ok: true, homework: clean, updated_at: row.updated_at });
  }

  /* 大屏端免密消消乐编辑：科代表直接登记各科未交作业情况。
     只改 board.data.fun 一个字段，其他数据（积分/名单/课表/作业等）一律不碰，
     因此无需登录、也不会放大权限面。条数/长度上限防止误填刷屏。 */
  if (p === '/api/fun' && method === 'POST') {
    const body = await readBody(req);
    const key = decodeURIComponent(String(body.key || '').trim() || 'main');
    const fun = body.fun;
    if (!Array.isArray(fun) || fun.length > 30) return fail(res, 400, '消消乐格式错误或科目过多');
    const actor = currentUser(req);
    const clean = [];
    for (const f of fun) {
      if (!f || typeof f !== 'object') continue;
      const subject = String(f.subject || '其他').trim().slice(0, 12) || '其他';
      if (actor && !canEditSubject(actor, key, subject)) continue;
      const title = String(f.title || '任务').trim().slice(0, 120) || '任务';
      const total = Math.max(0, Math.min(9999, Number(f.total) || 0));
      const done = Math.max(0, Math.min(total, Number(f.done) || 0));
      const unfinished = String(f.unfinished || '').trim().slice(0, 500);
      clean.push({ subject: subject, title: title, total: total, done: done, unfinished: unfinished });
    }
    const row = db.boards[key] || { data: {}, updated_at: now(), owner_name: '' };
    row.data = row.data || {};
    backupBeforeChange('before-fun-' + key);
    if (actor && subjectsOf(actor, key)) {
      const others = Array.isArray(row.data.fun) ? row.data.fun.filter(x => !canEditSubject(actor, key, x && x.subject)) : [];
      row.data.fun = others.concat(clean);
    } else {
      row.data.fun = clean;
    }
    row.updated_at = now();
    row.owner_name = actor ? (actor.displayName || actor.phone) : '大屏消消乐编辑';
    nextRev(row);
    db.boards[key] = row;
    saveDb(db);
    return sendJson(res, 200, { ok: true, fun: clean, updated_at: row.updated_at });
  }

  /* E9 手机 H5 值日录入：只改 board.data.duty 一个字段，字段上限防刷屏。
     带登录态（手机端扫码后账号密码登录）；无登录态时也允许（与作业免密编辑一致，供大屏课代表用）。 */
  if (p === '/api/duty' && method === 'POST') {
    const body = await readBody(req);
    const key = decodeURIComponent(String(body.key || '').trim() || 'main');
    if (!db.classes.some(c => c.board_key === key)) return fail(res, 400, '班级不存在');
    const list = body.duty;
    if (!Array.isArray(list) || list.length > 40) return fail(res, 400, '值日格式错误或条目过多');
    const clean = [];
    for (const d of list) {
      if (!d || typeof d !== 'object') continue;
      const task = String(d.task || '').trim().slice(0, 60);
      if (!task) continue;
      clean.push({ task: task, names: String(d.names || '').trim().slice(0, 200) });
    }
    const row = db.boards[key] || { data: {}, updated_at: now(), owner_name: '' };
    row.data = row.data || {};
    backupBeforeChange('before-duty-' + key);
    row.data.duty = clean;
    row.updated_at = now();
    row.owner_name = '手机端录入';
    nextRev(row);
    db.boards[key] = row;
    saveDb(db);
    return sendJson(res, 200, { ok: true, duty: clean, updated_at: row.updated_at });
  }

  /* ---------- 权限 ---------- */
  if (p === '/api/access' && method === 'POST') {
    const u = requireUser(req, res);
    if (!u) return;
    const body = await readBody(req);
    if (body.displayName && String(body.displayName).trim()) {
      u.displayName = String(body.displayName).trim().slice(0, 20);
      saveDb(db);
    }
    return sendJson(res, 200, {
      role: u.role,
      classes: classesOf(u),
      displayName: u.displayName
    });
  }

  if (p === '/api/users/me' && method === 'PATCH') {
    const u = requireUser(req, res);
    if (!u) return;
    const body = await readBody(req);
    const name = String(body.displayName || '').trim();
    if (!name) return fail(res, 400, '姓名不能为空');
    if (name.length > 20) return fail(res, 400, '姓名不能超过 20 个字');
    u.displayName = name;
    saveDb(db);
    return sendJson(res, 200, { display_name: name });
  }

  if (p === '/api/users' && method === 'GET') {
    if (!requireAdmin(req, res)) return;
    // 软删除（blocked=true）的账号不再出现在后台用户列表；
    // 它们仍保留在 blocklist 里，可在"已停用"列表查看/恢复。
    const list = db.users
      .filter(u => !u.blocked)
      .map(u => Object.assign(publicUser(u), { classes: classesOf(u) }));
    return sendJson(res, 200, list);
  }

  // M8-G 管理员后台建号：本系统仅供学校班主任使用，不开放自助注册。
  // 管理员填姓名+手机号+初始密码建号，再在「分配班级」里勾选；账号密码由管理员线下分发。
  if (p === '/api/users' && method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await readBody(req);
    const phone = String(body.phone || '').replace(/\D/g, '');
    const password = String(body.password || '');
    const displayName = String(body.displayName || body.name || '').trim().slice(0, 20);
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '请输入正确的 11 位手机号');
    if (!displayName) return fail(res, 400, '请填写姓名');
    const strong = OPS_SECURITY ? OPS_SECURITY.validatePassword(password) : { ok: password.length >= 6 };
    if (!strong.ok) return fail(res, 400, strong.error || '密码至少 6 位');
    if (db.users.some(x => x.phone === phone)) return fail(res, 400, '该手机号已存在');
    if (db.blocklist.some(b => b.phone === phone)) return fail(res, 400, '该手机号在停用名单中，请先恢复');
    const role = body.role === 'admin' ? 'admin' : (body.role === 'subject_teacher' ? 'subject_teacher' : 'teacher');
    const u = makeUser(phone, password, role, displayName);
    u.mustChangePassword = true;
    if (role === 'subject_teacher') {
      u.subjects = Array.isArray(body.subjects) ? body.subjects.map(s => String(s).trim().slice(0, 12)).filter(Boolean) : [];
    }
    db.users.push(u);
    db.opsAudit = db.opsAudit || [];
    db.opsAudit.push({ at: now(), action: 'create-user', by: admin.displayName || admin.phone,
      user: displayName, phone: phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2'), role: role });
    saveDb(db);
    return sendJson(res, 200, Object.assign({ initialPassword: password }, publicUser(u)));
  }

  const assignMatch = /^\/api\/users\/([^/]+)\/assign$/.exec(p);
  if (assignMatch && method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const id = decodeURIComponent(assignMatch[1]);
    const body = await readBody(req);
    const key = String(body.boardKey || '');
    const user = db.users.find(u => u.id === id);
    if (!user) return fail(res, 404, '用户不存在');
    if (!db.classes.some(c => c.board_key === key)) return fail(res, 400, '班级不存在');
    const subjects = Array.isArray(body.subjects) ? body.subjects.map(s => String(s).trim().slice(0, 12)).filter(Boolean) : null;
    const assign = db.assignments.find(a => a.userId === id && a.boardKey === key);
    if (!assign) {
      const a = { userId: id, boardKey: key };
      if (user.role === 'subject_teacher' && subjects) a.subjects = subjects;
      db.assignments.push(a);
    } else if (user.role === 'subject_teacher' && subjects) {
      assign.subjects = subjects;
    }
    saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  const unassignMatch = /^\/api\/users\/([^/]+)\/assign\/([^/]+)$/.exec(p);
  if (unassignMatch && method === 'DELETE') {
    if (!requireAdmin(req, res)) return;
    const id = decodeURIComponent(unassignMatch[1]);
    const key = decodeURIComponent(unassignMatch[2]);
    db.assignments = db.assignments.filter(a => !(a.userId === id && a.boardKey === key));
    saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  // E2：管理员重置班主任密码。新密码必须由管理员显式提供并通过强密码校验，
  // 不生成后回传明文（避免审计泄露）；重置后吊销该用户所有会话，强制重新登录。
  const resetMatch = /^\/api\/users\/([^/]+)\/reset-password$/.exec(p);
  if (resetMatch && method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = decodeURIComponent(resetMatch[1]);
    const u = db.users.find(x => x.id === id);
    if (!u) return fail(res, 404, '用户不存在');
    const body = await readBody(req);
    const newPwd = String(body.newPassword || '');
    const strong = OPS_SECURITY ? OPS_SECURITY.validatePassword(newPwd) : { ok: newPwd.length >= 6 };
    if (!strong.ok) return fail(res, 400, strong.error || '新密码至少 6 位');
    if (u.role === 'admin' && u.id !== admin.id) {
      return fail(res, 403, '不能重置其他管理员的密码');
    }
    u.salt = crypto.randomBytes(16).toString('hex');
    u.passwordHash = hashPassword(newPwd, u.salt);
    u.mustChangePassword = true;
    Object.keys(db.sessions).forEach(t => { if (db.sessions[t].userId === id) delete db.sessions[t]; });
    db.opsAudit = db.opsAudit || [];
    db.opsAudit.push({ at: now(), action: 'reset-password', by: admin.displayName || admin.phone,
      user: u.displayName, phone: u.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') });
    saveDb(db);
    return sendJson(res, 200, { ok: true, message: '密码已重置，该用户所有登录已失效，需重新登录并修改密码' });
  }

  // E5：设置面板密码锁。PIN 按班级存 board.data.settingsPin（scrypt 哈希 + 盐），
  // 未设置时不锁；设置后，后台进入"班级管理"及大屏端设置抽屉需输入 PIN。
  const pinMatch = /^\/api\/settings-pin\/([^/]+)$/.exec(p);
  if (pinMatch) {
    const key = decodeURIComponent(pinMatch[1]);
    const u = requireUser(req, res);
    if (!u) return;
    if (!canEditBoard(u, key)) return fail(res, 403, '无权管理本班设置');
    const row = db.boards[key];
    if (!row) return fail(res, 404, '班级不存在');
    row.data = row.data || {};
    if (method === 'GET') {
      return sendJson(res, 200, { ok: true, enabled: !!row.data.settingsPin });
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const pin = String(body.pin || '').trim();
      if (!/^\d{4,8}$/.test(pin)) return fail(res, 400, 'PIN 需 4–8 位数字');
      const salt = crypto.randomBytes(16).toString('hex');
      row.data.settingsPin = { salt: salt, hash: hashPassword(pin, salt) };
      backupBeforeChange('before-settings-pin-' + key);
      row.updated_at = now();
      nextRev(row);
      saveDb(db);
      return sendJson(res, 200, { ok: true, enabled: true });
    }
    // 仅校验 PIN，不改数据：后台/大屏解除设置锁时调用
    if (method === 'PUT') {
      const body = await readBody(req);
      const pin = String(body.pin || '').trim();
      const cfg = row.data.settingsPin;
      if (!cfg) return sendJson(res, 200, { ok: true, enabled: false });
      if (hashPassword(pin, cfg.salt) !== cfg.hash) return fail(res, 400, 'PIN 不正确');
      return sendJson(res, 200, { ok: true, enabled: true, verified: true });
    }
    if (method === 'DELETE') {
      const body = await readBody(req);
      const pin = String(body.pin || '').trim();
      const cfg = row.data.settingsPin;
      if (!cfg) return sendJson(res, 200, { ok: true, enabled: false });
      if (hashPassword(pin, cfg.salt) !== cfg.hash) return fail(res, 400, 'PIN 不正确');
      delete row.data.settingsPin;
      row.updated_at = now();
      nextRev(row);
      saveDb(db);
      return sendJson(res, 200, { ok: true, enabled: false });
    }
  }

  const roleMatch = /^\/api\/users\/([^/]+)\/role$/.exec(p);
  if (roleMatch && method === 'PATCH') {
    if (!requireAdmin(req, res)) return;
    const id = decodeURIComponent(roleMatch[1]);
    const body = await readBody(req);
    const role = body.role === 'admin' ? 'admin' : (body.role === 'subject_teacher' ? 'subject_teacher' : 'teacher');
    const u = db.users.find(x => x.id === id);
    if (!u) return fail(res, 404, '用户不存在');
    if (u.role === 'admin' && role !== 'admin' &&
        db.users.filter(x => x.role === 'admin' && !x.blocked).length <= 1) {
      return fail(res, 400, '至少保留一名管理员');
    }
    u.role = role;
    if (role !== 'subject_teacher') delete u.subjects;
    else if (Array.isArray(body.subjects)) u.subjects = body.subjects.map(s => String(s).trim().slice(0, 12)).filter(Boolean);
    saveDb(db);
    return sendJson(res, 200, Object.assign(publicUser(u), { subjects: u.subjects || null }));
  }

  if (p === '/api/blocked' && method === 'GET') {
    if (!requireAdmin(req, res)) return;
    return sendJson(res, 200, db.blocklist.slice().reverse());
  }

  const deleteMatch = /^\/api\/users\/([^/]+)$/.exec(p);
  if (deleteMatch && method === 'DELETE') {
    if (!requireAdmin(req, res)) return;
    const id = decodeURIComponent(deleteMatch[1]);
    const u = db.users.find(x => x.id === id);
    if (!u) return fail(res, 404, '用户不存在');
    if (u.role === 'admin') return fail(res, 400, '不能删除管理员');
    u.blocked = true;
    db.assignments = db.assignments.filter(a => a.userId !== id);
    if (!db.blocklist.some(b => b.userId === id)) {
      db.blocklist.push({ userId: id, display_name: u.displayName, phone: u.phone, blocked_at: now() });
    }
    Object.keys(db.sessions).forEach(t => { if (db.sessions[t].userId === id) delete db.sessions[t]; });
    saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  const restoreMatch = /^\/api\/blocked\/([^/]+)\/restore$/.exec(p);
  if (restoreMatch && method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const id = decodeURIComponent(restoreMatch[1]);
    const u = db.users.find(x => x.id === id);
    if (!u) return fail(res, 404, '用户不存在');
    u.blocked = false;
    db.blocklist = db.blocklist.filter(b => b.userId !== id);
    saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  return fail(res, 404, '接口不存在：' + method + ' ' + p);
}

function serveStatic(req, res, urlObj) {
  let pathname;
  try { pathname = decodeURIComponent(urlObj.pathname); } catch (e) { return fail(res, 400, '路径错误'); }
  if (pathname === '/') pathname = '/index.html';
  const full = path.normalize(path.join(ROOT, pathname));
  if (full.indexOf(ROOT) !== 0) return fail(res, 403, '禁止访问');
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return fail(res, 404, '文件不存在');
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(full).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const rawHost = String(req.headers.host || 'localhost');
    const urlObj = new URL(req.url, 'http://' + rawHost);

    // M8-D：按 Host 头分班。c1~c8.smartlearner.top → class1~class8
    // 只重定向大屏/管理页（非 API），且 URL 未显式带 class 参数；
    // 前端 CloudAPI 现有逻辑会从 ?class= 写入 classScreenBoardKey，无需改前端。
    if (CENTRAL_OPS && urlObj.pathname.indexOf('/api/') !== 0) {
      const hostOnly = rawHost.toLowerCase().split(':')[0];
      const cm = /^c([1-8])\.smartlearner\.top$/.exec(hostOnly);
      if (cm && !urlObj.searchParams.has('class') &&
          /\/(index|admin)\.html$|\/tools\/class-screen\/?$/.test(urlObj.pathname)) {
        urlObj.searchParams.set('class', 'class' + cm[1]);
        res.writeHead(302, { 'Location': urlObj.pathname + urlObj.search, 'Cache-Control': 'no-store' });
        return res.end();
      }
    }

    if (urlObj.pathname.indexOf('/api/') === 0) {
      await handleApi(req, res, urlObj);
    } else {
      serveStatic(req, res, urlObj);
    }
  } catch (e) {
    console.error('[error] ' + e.stack);
    if (!res.headersSent) fail(res, 500, e.message || '服务器错误');
  }
});

server.listen(PORT, HOST, () => {
  console.log('班务大屏本地服务器已启动');
  console.log('  本机: http://127.0.0.1:' + PORT + '/tools/class-screen/index.html?class=main');
  console.log('  管理: http://127.0.0.1:' + PORT + '/tools/class-screen/admin.html');
  console.log('  数据: ' + DB_FILE);
  if (CENTRAL_OPS) console.log('  集中版账号由管理员后台创建并分发，不开放自助注册。');
  else console.log('  首个登录的手机号自动成为管理员，其余手机号登录自动注册为班主任。');
});
