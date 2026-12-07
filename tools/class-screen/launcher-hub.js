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
    '  background:rgba(30,36,50,.92);border:1px solid rgba(255,255,255,.20);border-radius:18px;',
    '  box-shadow:0 28px 80px rgba(0,0,0,.52),inset 0 1px rgba(255,255,255,.14);backdrop-filter:blur(24px) saturate(130%);-webkit-backdrop-filter:blur(24px) saturate(130%);color:#e9edf5;',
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
    '.lh-foot{padding:0 20px 14px;font-size:11px;color:#7d8798;border-top:1px solid rgba(255,255,255,.08);margin-top:2px;padding-top:10px}',
    '.lh-tools{position:fixed;right:22px;bottom:88px;width:520px;max-width:calc(100vw - 44px);z-index:9602;',
    '  background:rgba(16,20,28,.97);border:1px solid rgba(255,255,255,.18);border-radius:18px;padding:18px 20px;',
    '  box-shadow:0 24px 70px rgba(0,0,0,.55);backdrop-filter:blur(14px);color:#e9edf5}',
    '.lh-tools[hidden]{display:none}',
    '.lh-tools h3{margin:0 0 4px;font-size:16px}.lh-tools .lh-thint{font-size:11px;color:#98a2b3;margin-bottom:12px}',
    '.lh-tool-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}',
    '.lh-tool{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 4px;border-radius:12px;',
    '  background:rgba(255,255,255,.05);border:1px solid transparent;cursor:pointer;text-align:center}',
    '.lh-tool:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}',
    '.lh-tool .ti{font-size:24px}.lh-tool .tn{font-size:12px;line-height:1.3}'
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
  // 用户 2026-12-01 拍板：视频直播/视频录制/AI课堂反馈/家校留言/自习音量全部不做并删除入口；
  // 文件传输继续开发（中心上传 → 代理下发到班级一体机）。
  var MODULES = [
    { id: 'screen',    name: '班级大屏',   ico: '🖥️', c: 'orange', status: 'ok', go: function () { scrollTo('dashboardGrid'); } },
    { id: 'files',     name: '文件传输',   ico: '📁', c: 'green',  status: 'ok', go: function () { adminGo('files'); } },
    { id: 'exam',      name: '考试时钟',   ico: '⏰', c: 'yellow', status: 'ok', go: function () { scrollTo('dashboardGrid', 'countdown'); } },
    { id: 'teacherMsg',name: '老师留言',   ico: '💬', c: 'purple', status: 'ok', go: function () { adminGo('shout'); } },
    { id: 'settings',  name: '系统设置',   ico: '⚙️', c: 'gray',   status: 'ok', go: function () { adminGo('manage', 'basic'); } },
    { id: 'attend',    name: '学生考勤',   ico: '✅', c: 'teal',   status: 'ok', go: function () { adminGo('tools'); } },
    { id: 'clock',     name: '桌面时钟',   ico: '🕐', c: 'orange', status: 'ok', go: function () { flash('clockTime', '顶栏常驻时钟'); } },
    { id: 'timer',     name: '计时器',     ico: '⏱️', c: 'purple', status: 'ok', go: function () { adminGo('tools'); } },
    { id: 'schedule',  name: '班级课表',   ico: '📅', c: 'green',  status: 'ok', go: function () { scrollTo('dashboardGrid', 'schedule'); } },
    { id: 'random',    name: '随机抽取',   ico: '🎲', c: 'blue',   status: 'ok', go: function () { randomPick(); } },
    { id: 'affairs',   name: '学生班务',   ico: '📋', c: 'yellow', status: 'ok', go: function () { scrollTo('dashboardGrid', 'homework'); } },
    // 可扩展工具调用入口：清单由后台配置 board.data.toolShortcuts，后续加工具无需改本文件
    { id: 'tools',     name: '工具调用',   ico: '🧰', c: 'teal',   status: 'ok', go: function () { openTools(); } }
  ];

  /* E8：宫格自定义。配置存 board.data.launcherConfig = { order:[id...], hidden:[id...] }。
     权限：灰显(none)项永远不允许加入，即使配置里有也会被过滤。 */
  var runtimeOrder = MODULES.map(function (m) { return m.id; });
  var runtimeHidden = {};
  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    var valid = {};
    MODULES.forEach(function (m) { valid[m.id] = m.status === 'ok'; });
    if (Array.isArray(cfg.order)) {
      var order = cfg.order.filter(function (id) { return valid[id]; });
      MODULES.forEach(function (m) { if (order.indexOf(m.id) < 0) order.push(m.id); });
      runtimeOrder = order;
    }
    if (Array.isArray(cfg.hidden)) cfg.hidden.forEach(function (id) { if (valid[id]) runtimeHidden[id] = 1; });
    renderGrid();
  }
  function loadConfig() {
    try {
      var key = new URLSearchParams(location.search).get('class') ||
        (localStorage.getItem('classScreenBoardKey') || 'main');
      if (window.CloudAPI && window.CloudAPI.loadBoard) {
        window.CloudAPI.loadBoard(key).then(function (row) {
          applyConfig(row && row.data && row.data.launcherConfig);
          var sc = row && row.data && row.data.toolShortcuts;
          if (Array.isArray(sc) && sc.length) {
            tools = sc.filter(function (t) { return t && t.name; }).map(function (t) {
              return { name: String(t.name).slice(0, 16), icon: String(t.icon || '🔧').slice(0, 4),
                action: t.action, value: String(t.value || '').slice(0, 200) };
            });
            renderToolPanel();
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }
  function renderGrid() {
    var grid = panel.querySelector('.lh-grid');
    if (!grid) return;
    var byId = {};
    MODULES.forEach(function (m) { byId[m.id] = m; });
    grid.innerHTML = runtimeOrder.filter(function (id) { return !runtimeHidden[id]; }).map(function (id) {
      var m = byId[id]; if (!m) return '';
      var disabled = m.status !== 'ok';
      return '<div class="lh-item' + (disabled ? ' disabled' : '') + '" data-id="' + m.id + '"' +
        ' title="' + (m.note || '打开' + m.name) + '">' +
        '<div class="lh-ico" style="background:' + COLORS[m.c] + '">' + m.ico + '</div>' +
        '<div class="lh-name">' + m.name + '</div>' +
        (m.note ? '<div class="lh-note">' + m.note + '</div>' : '') + '</div>';
    }).join('');
  }

  /* 工具调用清单：默认内置；后台配置 board.data.toolShortcuts 后整体替换。
     每项 { name, icon, action, value }：
       action='builtin' → value 为内置工具标识；'page' → 跳后台页；'url' → 新窗口打开链接。 */
  var DEFAULT_TOOLS = [
    { name: '随机点名', icon: '🎲', action: 'builtin', value: 'random' },
    { name: '抽奖转盘', icon: '🎡', action: 'builtin', value: 'wheel' },
    { name: '课堂计时', icon: '⏱️', action: 'page', value: 'tools' },
    { name: '考勤登记', icon: '✅', action: 'page', value: 'tools' },
    { name: '教室喊话', icon: '💬', action: 'page', value: 'shout' },
    { name: '作业录入', icon: '📝', action: 'page', value: 'manage&sub=homework' },
    { name: '文件传输', icon: '📁', action: 'page', value: 'files' },
    { name: '教师寄语', icon: '✦', action: 'page', value: 'manage&sub=basic' }
  ];
  var tools = DEFAULT_TOOLS.slice();
  function runTool(t) {
    if (!t) return;
    if (t.action === 'builtin') {
      if (t.value === 'random') return randomPick();
      if (t.value === 'wheel') {
        var wheel = document.getElementById('ceWheel');
        if (wheel) { wheel.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash('ceWheel', '点击抽奖开始'); }
        return;
      }
    }
    if (t.action === 'page') return adminGo(t.value);
    if (t.action === 'url' && /^https?:\/\//i.test(t.value || '')) { window.open(t.value, '_blank'); return; }
    toastTool('工具暂不可用：' + t.name);
  }
  function toastTool(msg) {
    var el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:9999;background:rgba(16,20,28,.95);color:#fff;padding:10px 18px;border-radius:10px;font-size:13px';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2200);
  }
  function renderToolPanel() {
    var host = document.getElementById('toolPanelGrid');
    if (!host) return;
    host.innerHTML = tools.map(function (t, i) {
      return '<div class="lh-tool" data-tool="' + i + '" title="' + escAttr(t.name) + '">' +
        '<span class="ti">' + escText(t.icon || '🔧') + '</span>' +
        '<span class="tn">' + escText(t.name) + '</span></div>';
    }).join('') || '<div class="lh-thint">后台尚未配置工具</div>';
  }
  function escText(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escAttr(s) { return escText(s); }
  function openTools() {
    renderToolPanel();
    var p = document.getElementById('toolPanel');
    if (p) p.hidden = false;
  }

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
  panel.innerHTML = '<div class="lh-head"><span class="lh-leaf"></span>' +
    '<span class="lh-title">班务大屏</span><span class="lh-ver">8.0.5 · 集中版</span>' +
    '<button class="lh-close" title="关闭">×</button></div>' +
    '<div class="lh-grid"></div>' +
    '<div class="lh-foot">常驻悬浮球 · 点击弹出功能宫格 · 显示项与排序可在后台自定义</div>';

  var toolPanel = document.createElement('div');
  toolPanel.className = 'lh-tools';
  toolPanel.id = 'toolPanel';
  toolPanel.hidden = true;
  toolPanel.innerHTML = '<h3>工具调用</h3>' +
    '<div class="lh-thint">常用教学工具一键直达 · 清单可在后台「工具调用配置」维护</div>' +
    '<div class="lh-tool-grid" id="toolPanelGrid"></div>' +
    '<div style="margin-top:12px;text-align:right"><button class="lh-close" id="toolPanelClose" style="font-size:12px;color:#98a2b3;background:none;border:0;cursor:pointer">关闭</button></div>';

  document.body.appendChild(panel);
  document.body.appendChild(toolPanel);
  document.body.appendChild(fab);
  renderGrid();
  renderToolPanel();
  loadConfig();
  toolPanel.querySelector('#toolPanelClose').addEventListener('click', function () { toolPanel.hidden = true; });
  toolPanel.querySelector('#toolPanelGrid').addEventListener('click', function (e) {
    var el = e.target.closest('[data-tool]'); if (!el) return;
    var t = tools[+el.dataset.tool]; if (!t) return;
    toolPanel.hidden = true;
    try { runTool(t); } catch (err) { console.warn('[launcher] 工具调用失败', t.name, err); }
  });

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
    version: '8.0.5-M8I',
    open: function () { toggle(true); },
    close: function () { toggle(false); },
    applyConfig: applyConfig,
    modules: MODULES.map(function (m) { return { id: m.id, name: m.name, status: m.status }; })
  };
})();
