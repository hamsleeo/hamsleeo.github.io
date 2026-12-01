/* 常驻悬浮球 · 全局功能宫格（借鉴小橙看班 V4.3.1.6 的交互模式）
 * 交互：右下角常驻吉祥物球 → 点击弹出 6 列宫格面板 → 点格子跳到本项目的对应功能；
 *       尚未在集中版实现的能力灰显并说明原因，不误导用户。
 * 零依赖、自注入样式；不改动 app.js 任何逻辑，仅调用已暴露的 window API 或跳 admin.html。
 */
(function () {
  'use strict';
  if (window.__launcherHubLoaded) return;
  // 布局预览/教师内嵌编辑模式不显示悬浮球，避免干扰拖拽与截图
  if (new URLSearchParams(location.search).get('mode') === 'layout' ||
      new URLSearchParams(location.search).get('mode') === 'admin') return;
  window.__launcherHubLoaded = true;

  var CSS = [
    '.lh-fab{position:fixed;right:22px;bottom:22px;width:56px;height:56px;border-radius:50%;',
    '  background:linear-gradient(145deg,#ffb25e,#f4761f);box-shadow:0 8px 26px rgba(244,118,31,.42),inset 0 2px 4px rgba(255,255,255,.6);',
    '  border:2px solid rgba(255,255,255,.68);cursor:pointer;z-index:9600;display:flex;align-items:center;justify-content:center;',
    '  transition:transform .18s ease;user-select:none}',
    '.lh-fab:hover{transform:scale(1.08)}.lh-fab:active{transform:scale(.96)}',
    '.lh-fab svg{width:40px;height:40px;pointer-events:none}',
    '.lh-fab .lh-dot{position:absolute;top:2px;right:3px;width:9px;height:9px;border-radius:50%;background:#22c55e;border:2px solid #fff}',
    '.lh-panel{position:fixed;right:22px;bottom:88px;width:640px;max-width:calc(100vw - 44px);z-index:9601;',
    '  background:rgba(16,20,28,.96);border:1px solid rgba(255,255,255,.18);border-radius:18px;',
    '  box-shadow:0 24px 70px rgba(0,0,0,.5);backdrop-filter:blur(14px);color:#e9edf5;',
    '  transform-origin:bottom right;transition:opacity .16s ease,transform .16s ease}',
    '.lh-panel[hidden]{display:none}',
    '.lh-head{display:flex;align-items:center;gap:10px;padding:16px 20px 8px}',
    '.lh-head .lh-leaf{width:20px;height:20px;border-radius:60% 10% 60% 10%;background:linear-gradient(145deg,#8fe36a,#37a83e);transform:rotate(-30deg)}',
    '.lh-title{font-size:16px;font-weight:700;letter-spacing:.5px}',
    '.lh-ver{font-size:12px;color:#98a2b3;margin-left:4px}',
    '.lh-close{margin-left:auto;background:none;border:none;color:#98a2b3;font-size:22px;line-height:1;cursor:pointer;padding:2px 6px}',
    '.lh-close:hover{color:#fff}',
    '.lh-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;padding:14px 18px 20px}',
    '.lh-item{display:flex;flex-direction:column;align-items:center;gap:7px;padding:12px 4px 10px;border-radius:12px;',
    '  background:rgba(255,255,255,.05);border:1px solid transparent;cursor:pointer;transition:background .15s,border-color .15s}',
    '.lh-item:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}',
    '.lh-item.disabled{opacity:.42;cursor:not-allowed;filter:grayscale(.55)}',
    '.lh-item.disabled:hover{background:rgba(255,255,255,.05);border-color:transparent}',
    '.lh-ico{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;',
    '  font-size:23px;color:#fff;box-shadow:0 6px 16px rgba(0,0,0,.22)}',
    '.lh-name{font-size:12.5px;white-space:nowrap;text-align:center}',
    '.lh-note{font-size:10px;color:#fca5a5;white-space:nowrap}',
    '.lh-foot{padding:0 20px 14px;font-size:11px;color:#7d8798;border-top:1px solid rgba(255,255,255,.08);margin-top:2px;padding-top:10px}'
  ].join('');
  var s = document.createElement('style');
  s.id = 'lh-style';
  s.textContent = CSS;
  document.head.appendChild(s);

  // 图标配色对应小橙看班截图的六色风格
  var COLORS = {
    orange: 'linear-gradient(145deg,#ffb457,#f4761f)',
    pink: 'linear-gradient(145deg,#ff7fa6,#e8386b)',
    green: 'linear-gradient(145deg,#5fd68a,#1ea64c)',
    blue: 'linear-gradient(145deg,#5eb8ff,#2b6fe0)',
    purple: 'linear-gradient(145deg,#b98cff,#7c3aed)',
    yellow: 'linear-gradient(145deg,#ffd166,#ef9c18)',
    teal: 'linear-gradient(145deg,#5eead4,#0d9488)',
    gray: 'linear-gradient(145deg,#aab3c2,#64748b)'
  };

  /* 16 模块：id / 名称 / 图标 / 颜色 / 动作 / 状态说明
   * 状态：ok = 集中版已有对应能力；partial = 部分能力；none = 未实现（灰显）
   */
  var MODULES = [
    { id: 'screen',    name: '班级大屏',   ico: '🖥️', c: 'orange', status: 'ok', go: function () { scrollTo('dashboardGrid'); } },
    { id: 'live',      name: '视频直播',   ico: '📹', c: 'pink',   status: 'none', note: '需摄像头推流，规划中' },
    { id: 'record',    name: '视频录制',   ico: '⏺️', c: 'pink',   status: 'none', note: '依赖本机录制，规划中' },
    { id: 'ai',        name: 'AI课堂反馈', ico: '🤖', c: 'blue',   status: 'none', note: '需求已删除' },
    { id: 'files',     name: '文件传输',   ico: '📁', c: 'green',  status: 'none', note: '仅传输记录，无传输' },
    { id: 'exam',      name: '考试时钟',   ico: '⏰', c: 'yellow', status: 'ok', go: function () { scrollTo('dashboardGrid', 'countdown'); } },
    { id: 'teacherMsg',name: '老师留言',   ico: '💬', c: 'purple', status: 'ok', go: function () { adminGo('shout'); } },
    { id: 'homeMsg',   name: '家校留言',   ico: '💬', c: 'green',  status: 'none', note: '规划不做' },
    { id: 'settings',  name: '系统设置',   ico: '⚙️', c: 'gray',   status: 'ok', go: function () { adminGo('manage', 'settings'); } },
    { id: 'attend',    name: '学生考勤',   ico: '✅', c: 'teal',   status: 'ok', go: function () { adminGo('tools'); } },
    { id: 'clock',     name: '桌面时钟',   ico: '🕐', c: 'orange', status: 'ok', go: function () { flash('clockTime', '顶栏常驻时钟'); } },
    { id: 'timer',     name: '计时器',     ico: '⏱️', c: 'purple', status: 'ok', go: function () { adminGo('tools'); } },
    { id: 'schedule',  name: '班级课表',   ico: '📅', c: 'green',  status: 'ok', go: function () { scrollTo('dashboardGrid', 'schedule'); } },
    { id: 'random',    name: '随机抽取',   ico: '🎲', c: 'blue',   status: 'ok', go: function () { randomPick(); } },
    { id: 'volume',    name: '自习音量',   ico: '🔊', c: 'pink',   status: 'none', note: '分贝检测在 V2 归档版' },
    { id: 'affairs',   name: '学生班务',   ico: '📋', c: 'yellow', status: 'ok', go: function () { scrollTo('dashboardGrid', 'homework'); } }
  ];

  var fab = document.createElement('div');
  fab.className = 'lh-fab';
  fab.id = 'launcherFab';
  fab.title = '功能宫格（借鉴小橙看班交互）';
  fab.setAttribute('role', 'button');
  fab.setAttribute('aria-label', '打开功能宫格');
  fab.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true">' +
    '<defs><linearGradient id="lhFace" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#ffd8a8"/><stop offset="1" stop-color="#ffb36b"/></linearGradient></defs>' +
    '<circle cx="32" cy="34" r="21" fill="url(#lhFace)" stroke="#fff" stroke-width="2"/>' +
    '<path d="M30 14 q4 -9 10 -6 q-3 1 -4 6" fill="#4f8f3a"/>' +
    '<circle cx="25" cy="31" r="2.6" fill="#5b3a1f"/><circle cx="39" cy="31" r="2.6" fill="#5b3a1f"/>' +
    '<path d="M26 41 q6 5 12 0" fill="none" stroke="#5b3a1f" stroke-width="2.4" stroke-linecap="round"/>' +
    '<circle cx="19" cy="38" r="3" fill="#ff8f8f" opacity=".6"/><circle cx="45" cy="38" r="3" fill="#ff8f8f" opacity=".6"/>' +
    '</svg><span class="lh-dot"></span>';

  var panel = document.createElement('div');
  panel.className = 'lh-panel';
  panel.id = 'launcherPanel';
  panel.hidden = true;
  var gridHtml = MODULES.map(function (m) {
    var disabled = m.status !== 'ok';
    return '<div class="lh-item' + (disabled ? ' disabled' : '') + '" data-id="' + m.id + '"' +
      ' title="' + (m.note || '打开' + m.name) + '">' +
      '<div class="lh-ico" style="background:' + COLORS[m.c] + '">' + m.ico + '</div>' +
      '<div class="lh-name">' + m.name + '</div>' +
      (m.note ? '<div class="lh-note">' + m.note + '</div>' : '') + '</div>';
  }).join('');
  panel.innerHTML = '<div class="lh-head"><span class="lh-leaf"></span>' +
    '<span class="lh-title">班务大屏</span><span class="lh-ver">8.0.2 · 集中版</span>' +
    '<button class="lh-close" title="关闭">×</button></div>' +
    '<div class="lh-grid">' + gridHtml + '</div>' +
    '<div class="lh-foot">常驻悬浮球 · 点击弹出功能宫格 · 灰色项为集中版暂未实现的能力</div>';

  document.body.appendChild(panel);
  document.body.appendChild(fab);

  function toggle(force) {
    var show = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !show;
  }
  fab.addEventListener('click', function () { toggle(); });
  panel.querySelector('.lh-close').addEventListener('click', function () { toggle(false); });
  document.addEventListener('click', function (e) {
    if (panel.hidden) return;
    if (!panel.contains(e.target) && !fab.contains(e.target)) toggle(false);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') toggle(false); });

  panel.querySelector('.lh-grid').addEventListener('click', function (e) {
    var item = e.target.closest('.lh-item');
    if (!item || item.classList.contains('disabled')) return;
    var m = MODULES.filter(function (x) { return x.id === item.dataset.id; })[0];
    if (!m || typeof m.go !== 'function') return;
    toggle(false);
    try { m.go(); } catch (err) { console.warn('[launcher] 跳转失败', m.id, err); }
  });

  function scrollTo(gridId, moduleName) {
    var target = moduleName ? document.querySelector('[data-module="' + moduleName + '"]') : document.getElementById(gridId);
    if (!target) target = document.getElementById(gridId);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.style.transition = 'box-shadow .3s';
    target.style.boxShadow = '0 0 0 3px rgba(255,190,90,.85)';
    setTimeout(function () { target.style.boxShadow = ''; }, 1800);
  }
  function adminGo(page, sub) {
    var url = 'admin.html';
    if (page) url += '?page=' + encodeURIComponent(page);
    if (sub) url += '&sub=' + encodeURIComponent(sub);
    window.open(url, '_blank');
  }
  function flash(id, label) {
    var el = document.getElementById(id);
    if (!el) return;
    var old = el.textContent;
    el.textContent = label || '已定位';
    setTimeout(function () { el.textContent = old; }, 2000);
  }
  function randomPick() {
    if (typeof window.ClassScreenRollCall !== 'undefined' && window.ClassScreenRollCall.toggle) {
      window.ClassScreenRollCall.toggle(true);
      return;
    }
    var wheel = document.getElementById('ceWheel');
    if (wheel) { wheel.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash('ceWheel', '点击抽奖开始'); }
  }

  window.LauncherHub = {
    version: '8.0.4-M8H',
    open: function () { toggle(true); },
    close: function () { toggle(false); },
    modules: MODULES.map(function (m) { return { id: m.id, name: m.name, status: m.status }; })
  };
})();
