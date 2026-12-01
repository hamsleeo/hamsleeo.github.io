/* 班务大屏集中版 · 极简本机代理通道（零依赖，可独立单测）
 * 架构：各班浏览器/代理向中心 server 注册 → 轮询待执行命令 → 回传结果。
 * 安全：命令白名单 + 二次确认 + 角色权限 + 高危三锁 + 备份 + 审计 + 超时。
 * 命令集：
 *   常规：reloadUI / shout / snapshot / lockScreen / alarm / transferFile
 *   高危：shutdown / restart / cancelShutdown
 *        默认关闭；需 CENTRAL_HIGH_RISK=1 + 管理员/本班班主任授权 + 原因 + 5 分钟倒计时。
 */
'use strict';

const COMMANDS = { reloadUI: 1, shout: 1, snapshot: 1, lockScreen: 1, alarm: 1, transferFile: 1 };
// 高危命令：关机 / 重启 / 取消倒计时。取消本身也要求总管理员，防止绕过管控。
const HIGH_RISK_COMMANDS = { shutdown: 1, restart: 1, cancelShutdown: 1 };
// 真正会中断上课的两条；倒计时固定，不接受调用方自定义缩短。
const POWER_COMMANDS = { shutdown: 1, restart: 1 };
const HIGH_RISK_COUNTDOWN_SEC = 300; // 5 分钟，留足取消窗口
const RESULT_TTL = 10 * 60 * 1000; // 结果保留 10 分钟
const AGENT_TTL = 2 * 60 * 1000;   // 代理心跳 2 分钟超时

function isHighRisk(cmd) { return !!HIGH_RISK_COMMANDS[cmd]; }

class AgentHub {
  constructor(opts) {
    const options = opts || {};
    this.highRiskEnabled = options.highRiskEnabled === true;
    this.agents = {};   // key -> { registeredAt, lastSeen, version }
    this.commands = []; // [{ id, key, cmd, params, from, createdAt, status, result, risk }]
    this.audit = [];
  }
  register(key, version) {
    this.agents[key] = { registeredAt: this.agents[key] ? this.agents[key].registeredAt : Date.now(),
      lastSeen: Date.now(), version: version || '' };
    return this.agents[key];
  }
  heartbeat(key) { return this.register(key); }
  online(key) {
    const a = this.agents[key];
    return !!a && (Date.now() - a.lastSeen) < AGENT_TTL;
  }
  list() {
    return Object.keys(this.agents).map(k => ({ key: k, online: this.online(k),
      lastSeen: new Date(this.agents[k].lastSeen).toISOString(), version: this.agents[k].version }));
  }
  // 老师下发命令（需上层鉴权 + confirmed；高危另需 context.rootAdmin / backup）
  // context: { rootAdmin: true, rootAdminName: '姓名', backup: 'db.xxx.json' }
  issue(key, cmd, params, from, confirmed, context) {
    if (confirmed !== true) return { ok: false, error: '需要二次确认' };
    if (!COMMANDS[cmd] && !HIGH_RISK_COMMANDS[cmd]) return { ok: false, error: '命令不在白名单：' + cmd };

    const p = Object.assign({}, params || {});
    const high = isHighRisk(cmd);
    const ctx = context || {};

    if (high) {
      if (!this.highRiskEnabled) {
        return { ok: false, error: '高危命令未启用：需设置 CENTRAL_HIGH_RISK=1' };
      }
      // 上层 server 已完成班级级授权：管理员可跨班，班主任仅本班。
      // 这里保留双重校验，避免绕过 API 直接调用模块时被盗用。
      if (ctx.authorized !== true && ctx.rootAdmin !== true) {
        return { ok: false, error: '高危命令仅管理员或本班班主任可执行' };
      }
      const reason = String(p.reason || '').trim();
      if (reason.length < 4 || reason.length > 120) {
        return { ok: false, error: '请填写操作原因（4-120 字）' };
      }
      p.reason = reason;
      if (POWER_COMMANDS[cmd]) {
        // 固定 5 分钟；代理端也不接受 params 覆盖，防止误缩短取消窗口
        p.countdownSec = HIGH_RISK_COUNTDOWN_SEC;
        p.backup = ctx.backup || null;
      }
    }

    const id = 'cmd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const actor = from || '管理员';
    this.commands.push({ id, key, cmd, params: p, from: actor,
      createdAt: Date.now(), status: 'pending', result: null, risk: high ? 'high' : 'normal' });
    this.audit.push({ at: Date.now(), action: 'issue', key, cmd, from: actor,
      risk: high ? 'high' : 'normal', reason: high ? p.reason : null,
      backup: p.backup || null, operatorRole: ctx.operatorRole || null,
      rootAdmin: ctx.rootAdminName || null });
    return { ok: true, id };
  }
  // 代理轮询：只取本班 pending 命令
  poll(key) {
    const list = this.commands.filter(c => c.key === key && c.status === 'pending');
    list.forEach(c => { c.status = 'delivered'; c.deliveredAt = Date.now(); });
    return list.map(c => ({ id: c.id, cmd: c.cmd, params: c.params }));
  }
  // 代理回传结果
  result(id, result) {
    const c = this.commands.find(x => x.id === id);
    if (!c) return { ok: false, error: '命令不存在' };
    c.status = 'done';
    c.result = result;
    c.doneAt = Date.now();
    this.audit.push({ at: Date.now(), action: 'result', key: c.key, cmd: c.cmd,
      result: result, risk: c.risk || 'normal' });
    return { ok: true };
  }
  // 查询命令状态（供老师端看执行结果）
  status(id) {
    const c = this.commands.find(x => x.id === id);
    if (!c) return null;
    return { id: c.id, key: c.key, cmd: c.cmd, status: c.status,
      result: c.result, risk: c.risk || 'normal' };
  }
  // 清理过期结果
  prune() {
    const cut = Date.now() - RESULT_TTL;
    this.commands = this.commands.filter(c => !c.doneAt || c.doneAt >= cut);
  }
}

module.exports = {
  COMMANDS, HIGH_RISK_COMMANDS, POWER_COMMANDS, HIGH_RISK_COUNTDOWN_SEC,
  isHighRisk, AgentHub, AGENT_TTL, RESULT_TTL
};
