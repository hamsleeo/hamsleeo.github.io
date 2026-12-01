/* 班务大屏集中版 · 账号安全（零依赖，可独立单测）
 * 修复第一版两个坑：
 *   ④ 弱密码 + 无登录锁定。
 * 提供：
 *   - validatePassword：强密码校验（>=10位，字母+数字，可含符号）
 *   - LoginGuard：登录失败锁定（5 次 / 15 分钟，按 phone+IP 记录，内存态 + 可持久化）
 *   - generateInitialPassword：按班生成随机初始密码
 */
'use strict';

const crypto = require('crypto');

const LOCK_THRESHOLD = 5;
const LOCK_MS = 15 * 60 * 1000;

function validatePassword(pwd) {
  const s = String(pwd || '');
  if (s.length < 10) return { ok: false, error: '密码至少 10 位' };
  if (!/[A-Za-z]/.test(s)) return { ok: false, error: '密码需包含字母' };
  if (!/[0-9]/.test(s)) return { ok: false, error: '密码需包含数字' };
  // 拒绝常见弱密码
  const weak = /^(Test@?123456|Class@?2026|1234567890|password|admin1234|Aa12345678)$/i;
  if (weak.test(s)) return { ok: false, error: '该密码过于常见，请更换' };
  return { ok: true };
}

function generateInitialPassword(seed) {
  // 12 位：大写/小写/数字/符号各取，保证通过 validatePassword
  const U = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const L = 'abcdefghjkmnpqrstuvwxyz';
  const D = '23456789';
  const S = '@#$%&-_';
  const pick = set => set[crypto.randomInt(set.length)];
  const chars = [pick(U), pick(L), pick(D), pick(S)];
  const all = U + L + D + S;
  for (let i = 0; i < 8; i++) chars.push(pick(all));
  // Fisher-Yates 洗牌，避免固定位置规律
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// 失败锁定：key 独立，达到阈值后锁定 LOCK_MS，期间校验直接拒绝
class LoginGuard {
  constructor(opts) {
    this.threshold = (opts && opts.threshold) || LOCK_THRESHOLD;
    this.lockMs = (opts && opts.lockMs) || LOCK_MS;
    this.records = {};
    this.audit = [];
  }
  key(phone, ip) { return String(phone) + '|' + String(ip || '-'); }
  check(phone, ip) {
    const k = this.key(phone, ip);
    const r = this.records[k];
    if (!r) return { ok: true };
    if (r.until && this._now() < r.until) {
      return { ok: false, locked: true, remainMs: r.until - this._now(), fails: r.fails };
    }
    if (r.until && this._now() >= r.until) { delete this.records[k]; }
    return { ok: true };
  }
  fail(phone, ip) {
    const k = this.key(phone, ip);
    const r = this.records[k] || { fails: 0, until: 0 };
    // 距上次失败超过锁定窗口则重新计数
    if (r.lastAt && this._now() - r.lastAt > this.lockMs) r.fails = 0;
    r.fails += 1;
    r.lastAt = this._now();
    if (r.fails >= this.threshold) {
      r.until = this._now() + this.lockMs;
      this.audit.push({ phone, ip, at: this._now(), event: 'locked', fails: r.fails });
    } else {
      this.audit.push({ phone, ip, at: this._now(), event: 'fail', fails: r.fails });
    }
    this.records[k] = r;
    return { fails: r.fails, locked: !!r.until, remainMs: r.until ? r.until - this._now() : 0 };
  }
  success(phone, ip) {
    const k = this.key(phone, ip);
    delete this.records[k];
    this.audit.push({ phone, ip, at: this._now(), event: 'success' });
  }
  // 测试用：推进时间（注入 now 偏移），避免真实等待 15 分钟
  _setNow(offsetMs) { this._nowOffset = offsetMs; }
  _now() { return Date.now() + (this._nowOffset || 0); }
}

module.exports = { LOCK_THRESHOLD, LOCK_MS, validatePassword, generateInitialPassword, LoginGuard };
