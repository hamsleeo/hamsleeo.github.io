/* 班务大屏集中版 · 增强模块（M8-C：迁移自 V2 M4/M5）
 * 依赖：window.CloudAPI（main 的本地服务器适配层）
 * 提供：随机点名 / 积分榜 / 寄语轮播 / 抽奖转盘 / 听写 / 消息角标 / 设备代理入口
 * 设计：完全独立，不修改 app.js 单体；数据写入 board.data 的新字段，
 *       沿用 main 的 rev 事件驱动同步（保存后大屏自动刷新）。
 */
(function () {
  'use strict';
  var API = null;
  var state = {};
  var timer = {};
  var boardKey = null;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function load() {
    if (!API) return Promise.resolve({});
    return API.loadBoard(boardKey).then(function (row) {
      state = (row && row.data) || {};
      return state;
    }).catch(function () { return {}; });
  }
  function session() {
    try { return API && API.getSession && API.getSession(); } catch (e) { return null; }
  }
  function save(section, value) {
    if (!API || !session()) return Promise.resolve(false);
    var next = Object.assign({}, state);
    next[section] = value;
    return API.saveBoard(next, session(), boardKey).then(function () {
      state = next; return true;
    }).catch(function () { return false; });
  }

  // ---------- 随机点名 ----------
  function randomPick() {
    var list = (state.students || []).filter(function (s) { return typeof s === 'string' && s.trim(); });
    if (!list.length) return { ok: false, error: '暂无学生名单' };
    var picked = list[Math.floor(Math.random() * list.length)];
    var log = (state.randomLog || []).slice(-50);
    log.push({ name: picked, at: Date.now() });
    save('randomLog', log);
    return { ok: true, name: picked };
  }
  function renderPoints(host) {
    if (!host) return;
    var pts = state.points || {};
    var rows = Object.keys(pts).map(function (k) { return { name: k, score: Number(pts[k]) || 0 }; })
      .sort(function (a, b) { return b.score - a.score; }).slice(0, 8);
    host.innerHTML = rows.length
      ? rows.map(function (r, i) { return '<div class="ce-row"><span>' + (i + 1) + '. ' + esc(r.name) +
          '</span><b>' + r.score + '</b></div>'; }).join('')
      : '<div class="ce-empty">暂无积分</div>';
  }
  function addPoint(name, delta) {
    var pts = Object.assign({}, state.points || {});
    pts[name] = (Number(pts[name]) || 0) + delta;
    return save('points', pts);
  }

  // ---------- 寄语轮播 ----------
  function startQuotes(host) {
    stop('quotes');
    var quotes = state.quotes || [];
    if (!quotes.length || !host) { if (host) host.hidden = true; return; }
    host.hidden = false;
    var i = 0;
    function show() {
      host.textContent = '“' + (quotes[i % quotes.length].text || '') + '”';
      i++;
    }
    show();
    timer.quotes = setInterval(show, 10000);
  }
  // ---------- 抽奖转盘 ----------
  function wheel(host) {
    if (!host) return null;
    var prizes = state.wheelPrizes || [];
    if (!prizes.length) return { ok: false, error: '暂无奖品设置' };
    stop('wheel');
    var ticks = 0;
    var max = 30 + Math.floor(Math.random() * 15);
    timer.wheel = setInterval(function () {
      host.textContent = prizes[Math.floor(Math.random() * prizes.length)].name || '';
      ticks++;
      if (ticks >= max) {
        clearInterval(timer.wheel); timer.wheel = null;
        var final = prizes[Math.floor(Math.random() * prizes.length)];
        host.textContent = '🎉 ' + (final.name || '');
      }
    }, 80);
    return { ok: true };
  }
  // ---------- 听写 ----------
  function dictation() {
    var words = state.dictationWords || [];
    if (!words.length) return null;
    var w = words[Math.floor(Math.random() * words.length)];
    return typeof w === 'string' ? w : w.word;
  }
  // ---------- 设备代理 ----------
  function deviceCommand(cmd, params) {
    // 极简代理：命令发给中心 server，由各班代理轮询执行（M8-C 服务端接口）
    var s = session();
    if (!s) return Promise.resolve({ ok: false, error: '请先登录' });
    return fetch('/api/agent/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (s.access_token || s.token || '') },
      body: JSON.stringify({ key: boardKey, cmd: cmd, params: params || {}, confirmed: true })
    }).then(function (r) { return r.json(); })
      .catch(function (e) { return { ok: false, error: e.message }; });
  }

  function stop(name) { if (timer[name]) { clearInterval(timer[name]); timer[name] = null; } }
  function stopAll() { Object.keys(timer).forEach(stop); }

  function init(api, key) {
    API = api || window.CloudAPI;
    boardKey = key || (API && API.getBoardKey && API.getBoardKey());
    return load().then(function () {
      startQuotes($('#ceQuotes'));
      renderPoints($('#cePoints'));
      return state;
    });
  }

  window.CentralEnhance = {
    init: init, load: load, stopAll: stopAll,
    randomPick: randomPick, renderPoints: renderPoints, addPoint: addPoint,
    startQuotes: startQuotes, wheel: wheel, dictation: dictation,
    deviceCommand: deviceCommand,
    state: function () { return state; },
    version: '8.0.0-M8C'
  };
})();
