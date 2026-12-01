/* 班务大屏集中版 · 极简本机代理通道（零依赖，可独立单测）
 * 架构：各班浏览器/代理向中心 server 注册 → 轮询待执行命令 → 回传结果。
 * 安全：命令白名单 + 二次确认 + 角色权限（下发需登录）+ 审计 + 超时。
 * 命令集：reloadUI / shout / snapshot / lockScreen / alarm（关机等高危需单独授权，默认不在白名单）。
 */
'use strict';

const COMMANDS = { reloadUI: 1, shout: 1, snapshot: 1, lockScreen: 1, alarm: 1 };
const RESULT_TTL = 10 * 60 * 1000; // 结果保留 10 分钟
const AGENT_TTL = 2 * 60 * 1000;   // 代理心跳 2 分钟超时

class AgentHub {
  constructor() {
    this.agents = {};   // key -> { registeredAt, lastSeen, version }
    this.commands = []; // [{ id, key, cmd, params, from, createdAt, status, result }]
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
  // 老师下发命令（需上层鉴权 + confirmed）
  issue(key, cmd, params, from, confirmed) {
    if (confirmed !== true) return { ok: false, error: '需要二次确认' };
    if (!COMMANDS[cmd]) return { ok: false, error: '命令不在白名单：' + cmd };
    const id = 'cmd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    this.commands.push({ id, key, cmd, params: params || {}, from: from || '管理员',
      createdAt: Date.now(), status: 'pending', result: null });
    this.audit.push({ at: Date.now(), action: 'issue', key, cmd, from: from || '管理员' });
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
    this.audit.push({ at: Date.now(), action: 'result', key: c.key, cmd: c.cmd, result: result });
    return { ok: true };
  }
  // 查询命令状态（供老师端看执行结果）
  status(id) {
    const c = this.commands.find(x => x.id === id);
    if (!c) return null;
    return { id: c.id, key: c.key, cmd: c.cmd, status: c.status, result: c.result };
  }
  // 清理过期结果
  prune() {
    const cut = Date.now() - RESULT_TTL;
    this.commands = this.commands.filter(c => !c.doneAt || c.doneAt >= cut);
  }
}

module.exports = { COMMANDS, AgentHub, AGENT_TTL, RESULT_TTL };
