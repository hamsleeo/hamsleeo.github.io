/* 班级管理中心：云端读写 + 行为簿式班级管理（免费版） */
(function () {
  'use strict';
  var state = createDefaultState();
  var session = null;
  var access = null;
  var allClasses = [];
  var pendingOtp = null;
  var codeOtp = null;
  var resetOtp = null;
  var registerName = '';
  var selectedStudents = new Set();
  var selectedAtt = new Set();
  var scoreMode = 'plus';
  var activeDim = state.dims[0];
  var activePage = 'home';
  var rollTimer = null;
  var rollNameText = '';
  var timerHandle = null, timerLeft = 0;

  var QUICK_SHOUTS = [
    '请安静下来，准备上课', '请各组组长收齐作业', '请坐端正，认真听讲',
    '下课了，请整理好桌面', '放学请关好门窗、带走垃圾', '请大家准备好课本和笔记',
    '距离考试还有一周，加油！', '请排好队，有序离开教室'
  ];
  // 大屏板块清单：key 与 data-module 一致，label 用于后台展示
  var MODULES = [
    { key: 'schedule', label: '今日课程表' }, { key: 'current', label: '当前课程' },
    { key: 'homework', label: '今日作业' }, { key: 'duty', label: '今日值日' },
    { key: 'countdown', label: '事件倒计时' }, { key: 'overview', label: '班级积分总览' },
    { key: 'fun', label: '今日消消乐' }, { key: 'groups', label: '小组积分榜' },
    { key: 'models', label: '今日榜样' }, { key: 'radar', label: '六维成长画像' },
    { key: 'notice', label: '公共栏 / 公告' }, { key: 'leave', label: '请假通报' },
    { key: 'attention', label: '需关注 · 近期流水' }
  ];

  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var cloudReady = CloudAPI.init();
  function dayKey(d) { d = d || new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  var todayKey = dayKey();

  function msg(t) { $('#authMsg').textContent = t || ''; }
  function toast(t) {
    var el = $('#toast'); el.textContent = t; el.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }
  function sync(t) { $('#sync').textContent = t; }
  function initials(name) { var s = String(name || '?').trim(); return s ? s.charAt(0) : '?'; }

  /* ---------- 页面导航 ---------- */
  function goto(page, subTab) {
    activePage = page;
    $$('.side-item').forEach(function (b) { b.classList.toggle('active', b.dataset.page === page); });
    $$('.page').forEach(function (p) { p.classList.toggle('active', p.dataset.pane === page); });
    if (page === 'home') renderHome();
    if (page === 'stats') renderStats();
    if (page === 'tools') { renderAttendance(); }
    if (page === 'files') renderFiles();
    if (page === 'manage') {
      refreshPinStatus();
      if (subTab) switchManageTab(subTab);
      renderManageLists();
    }
    if (page === 'access') renderAdminPanel();
    if (page === 'me') renderProfile();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  /* E5：设置面板密码锁。PIN 存服务端 board.data.settingsPin；本页会话解锁状态存 sessionStorage。
     保护范围：班级信息(basic) / 板块布局(layout) 两类敏感设置。 */
  var pinUnlocked = {};
  function pinKey() { return 'settingsPinUnlocked_' + CloudAPI.getBoardKey(); }
  function isPinUnlocked() {
    try { return sessionStorage.getItem(pinKey()) === '1'; } catch (e) { return !!pinUnlocked[CloudAPI.getBoardKey()]; }
  }
  function markPinUnlocked() {
    pinUnlocked[CloudAPI.getBoardKey()] = true;
    try { sessionStorage.setItem(pinKey(), '1'); } catch (e) {}
  }
  async function refreshPinStatus() {
    var el = $('#pinStatus'); if (!el) return;
    try {
      var r = await CloudAPI.settingsPin().status();
      el.textContent = r.enabled
        ? (isPinUnlocked() ? '已设置 PIN · 本次会话已解锁' : '已设置 PIN · 切换到「班级信息 / 板块布局」需输入 PIN')
        : '未设置 PIN：当前任何人进入后台都能修改班级信息与布局。建议设置。';
    } catch (e) { el.textContent = 'PIN 状态读取失败：' + e.message; }
  }
  function switchManageTab(tab) {
    // 敏感 tab 需 PIN 解锁
    if ((tab === 'basic' || tab === 'layout')) {
      CloudAPI.settingsPin().status().then(function (r) {
        if (!r.enabled || isPinUnlocked()) { doSwitch(tab); return; }
        var pin = prompt('该项设置已被 PIN 保护，请输入 4–8 位数字 PIN：');
        if (!pin) return;
        CloudAPI.settingsPin().verify(pin).then(function (v) {
          if (!v.ok) { toast('PIN 不正确'); return; }
          markPinUnlocked(); refreshPinStatus(); doSwitch(tab);
        }).catch(function (e) { toast('校验失败：' + e.message); });
      }).catch(function (e) { toast('PIN 状态读取失败：' + e.message); });
      return;
    }
    doSwitch(tab);
  }
  function doSwitch(tab) {
    $$('#manageTabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.mtab === tab); });
    $$('.subpane').forEach(function (p) { p.classList.toggle('active', p.dataset.spane === tab); });
  }

  /* ---------- 角色与班级权限 ---------- */
  function availableClasses() {
    if (!access) return [];
    if (access.role === 'admin') return allClasses;
    return allClasses.filter(function (c) { return access.classes.indexOf(c.board_key) >= 0; });
  }
  function renderClassOptions() {
    var list = availableClasses();
    var current = CloudAPI.getBoardKey();
    if (!list.some(function (c) { return c.board_key === current; })) {
      current = list.length ? list[0].board_key : current;
      CloudAPI.setBoardKey(current);
    }
    $('#classSelect').innerHTML = list.map(function (c) {
      return '<option value="' + esc(c.board_key) + '">' + esc(c.class_name) + '（' + esc(c.board_key) + '）</option>';
    }).join('') || '<option value="' + esc(current) + '">当前班级</option>';
    $('#classSelect').value = current;
  }
  function applyAccessUI() {
    var isAdmin = !!(access && access.role === 'admin');
    var isBlocked = !!(access && access.role === 'blocked');
    $$('.admin-only').forEach(function (el) { el.hidden = !isAdmin; });
    $('#blockedView').hidden = !isBlocked;
    var hasClass = !isBlocked && !!(access && (isAdmin || access.classes.length));
    $('#noAccess').hidden = hasClass || isBlocked;
    $('#mainContent').hidden = !hasClass;
    $$('.side-item').forEach(function (b) {
      var adminItem = b.classList.contains('admin-only');
      b.hidden = (!hasClass && b.dataset.page !== 'me') || (adminItem && !isAdmin);
    });
    $('#openScreen').hidden = isBlocked;
    if (!hasClass) { $('#myName').textContent = access ? access.displayName : '班主任'; return; }
    $('#who').textContent = access.displayName + ' · ' + (isAdmin ? '管理员' : '班主任');
    renderClassOptions();
    // 班级由管理员分配：管理员可切换，班主任只读不可选
    $('#classSelect').disabled = !isAdmin;
    $('#classSelect').title = isAdmin ? '切换当前班级' : '班级由管理员分配，班主任不可自行切换';
    renderProfile();
  }
  async function initAccess() {
    var name = registerName || null;
    access = await CloudAPI.getMyAccess(session, name);
    registerName = '';
    if (access.role !== 'blocked') allClasses = await CloudAPI.listClasses();
    applyAccessUI();
  }

  /* ---------- 管理员面板 ---------- */
  async function renderAdminPanel() {
    if (!access || access.role !== 'admin') return;
    try {
      allClasses = await CloudAPI.listClasses();
      $('#classLinks').innerHTML = allClasses.map(function (c) {
        return '<a class="class-link" href="' + esc(CloudAPI.boardUrl(c.board_key)) + '" target="_blank">' +
          esc(c.class_name) + ' · 大屏 ↗</a>';
      }).join('') || '<span class="hint">还没有班级，请先创建一个。</span>';

      var users = await CloudAPI.listUsers();
      window.__adminUsers = users; // E6：供科任学科保存时读取该用户已分配班级
      var adminCount = users.filter(function (u) { return u.role === 'admin'; }).length;
      // 是否待分配：非管理员且没有任何班级授权
      function isPending(u) { return u.role !== 'admin' && !(u.classes && u.classes.length); }
      var pending = users.filter(isPending);
      var assigned = users.filter(function (u) { return !isPending(u); });
      var pendingCount = pending.length;

      function renderUser(u) {
        var checks = allClasses.map(function (c) {
          var on = u.classes.indexOf(c.board_key) >= 0;
          return '<label class="class-check"><input type="checkbox" data-assign-user="' + esc(u.user_id) +
            '" data-assign-class="' + esc(c.board_key) + '"' + (on ? ' checked' : '') + ' />' + esc(c.class_name) + '</label>';
        }).join('');
        var isAdmin = u.role === 'admin';
        var isSubject = u.role === 'subject_teacher';
        var pendingUser = isPending(u);
        var roleCls = isAdmin ? ' admin' : (pendingUser ? ' pending' : '');
        var roleTxt = isAdmin ? '管理员' : (isSubject ? '科任老师' : (pendingUser ? '待分配' : '班主任'));
        // E6：科任老师显示学科勾选（逗号分隔输入）
        var subjectBox = isSubject
          ? '<div class="user-classes" style="font-size:12px">任教学科：<input class="mini-input" data-subjects="' + esc(u.user_id) +
            '" value="' + esc((u.subjects || []).join(',')) + '" placeholder="如：语文,数学" style="width:180px;padding:4px 6px" /> ' +
            '<button class="mini" data-save-subjects="' + esc(u.user_id) + '">保存学科</button></div>' : '';
        return '<div class="user-row' + (pendingUser ? ' pending-row' : '') + '">' +
          '<div class="user-top"><span class="user-name">' + esc(u.display_name) + '</span>' +
          '<span class="user-role' + roleCls + '">' + roleTxt + '</span>' +
          '<span class="user-id">' + esc(u.user_id) + '</span></div>' +
          '<div class="user-classes">' + (checks || '<span class="hint">尚未分配班级，勾选下方班级即成为该班班主任</span>') + '</div>' +
          subjectBox +
          '<div class="user-actions">' + (isAdmin && adminCount <= 1
            ? '<button class="mini" disabled title="至少保留一名管理员">最后管理员不可降级</button>'
            : '<button class="mini" data-set-role="' + esc(u.user_id) +
              '" data-next-role="teacher">' + (isAdmin ? '降为班主任' : '设为班主任') + '</button>') +
          (isAdmin ? '' : '<button class="mini sub" data-set-role="' + esc(u.user_id) +
              '" data-next-role="admin">设为管理员</button>') +
          (isAdmin ? '' : '<button class="mini sub" data-set-role="' + esc(u.user_id) +
              '" data-next-role="subject_teacher">设为科任</button>') +
          // E2：管理员重置密码（不回传新密码明文，由管理员线下输入并分发）
          '<button class="mini" data-reset-pwd="' + esc(u.user_id) + '" data-reset-name="' + esc(u.display_name) + '">重置密码</button>' +
          (isAdmin ? '' : '<button class="mini" style="color:#e05a5a" data-delete-user="' + esc(u.user_id) +
           '" data-delete-name="' + esc(u.display_name) + '">删除账号</button>') + '</div>' +
          '</div>';
      }
      var html = '';
      if (pendingCount) {
        html += '<div class="user-group-title pending-title">待分配（' + pendingCount + ' 人 · 已注册但未授权班级，登录后将等待分配）</div>';
        html += pending.map(renderUser).join('');
        html += '<div class="user-group-title">已授权班主任 / 管理员</div>';
      }
      html += assigned.map(renderUser).join('');
      $('#userList').innerHTML = html || '<span class="hint">还没有注册用户。老师注册后会出现在这里。</span>';

      var blocked = await CloudAPI.listBlocked();
      $('#blockedList').innerHTML = blocked.map(function (b) {
        return '<div class="user-row"><div class="user-top"><span class="user-name">' + esc(b.display_name || '班主任') + '</span>' +
          (b.phone ? '<span class="user-id">' + esc(b.phone) + '</span>' : '') + '</div>' +
          '<div class="user-actions"><button class="mini" data-restore="' + esc(b.user_id) + '">恢复注册</button></div></div>';
      }).join('') || '<span class="hint">没有被删除的班主任。</span>';
    } catch (e) { toast('加载权限面板失败：' + e.message); }
  }

  /* ---------- 表单序列化与回填 ---------- */
  function lines(k) { var el = $('[data-key="' + k + '"]'); return ((el && el.value) || '').split('\n').filter(function (x) { return x.trim(); }); }
  function serialize() {
    // 一周课表：day 1~7 分别读取；同时把当天课表同步到旧的 schedule 字段
    var ws = {};
    for (var d = 1; d <= 7; d++) {
      ws[d] = lines('schedule' + d).map(function (l) { var p = l.split('|'); return { subject: p[0] || '自习', start: p[1] || '08:00', end: p[2] || '08:40' }; });
    }
    var todayKey = new Date().getDay() || 7;
    var homework = lines('homework').map(function (l) { var p = l.split('|'); return { subject: p[0] || '其他', title: p[1] || '作业', detail: p[2] || '' }; });
    var by = {}; homework.forEach(function (h) { (by[h.subject] = by[h.subject] || []).push({ title: h.title, detail: h.detail }); });
    state.className = ($('[data-key="className"]').value || '').trim() || '班级';
    state.termStart = ($('[data-key="termStart"]').value || '').trim();
    state.slogan = $('[data-key="slogan"]').value || '';
    state.quote = $('[data-key="quote"]').value || '';
    state.countdown = { title: $('[data-key="countdownTitle"]').value || '班级活动', date: $('[data-key="countdownDate"]').value || state.countdown.date };
    state.weeklySchedule = ws;
    state.schedule = (ws[todayKey] && ws[todayKey].length) ? ws[todayKey] : (ws[1] || []);
    state.homework = Object.keys(by).map(function (k) { return { subject: k, items: by[k] }; });
    state.duty = lines('duty').map(function (l) { var p = l.split('|'); return { task: p[0] || '值日', names: p[1] || '' }; });
    state.announcements = lines('notices').map(function (l, i) { var p = l.split('|'); return { title: p[0] || '公告', text: p[1] || '', accent: p[2] || ['#ffc97a', '#7fd6c0', '#9db8ff'][i % 3] }; });
    state.leaves = lines('leaves').map(function (l) { var p = l.split('|'); return { name: p[0] || '', reason: p[1] || '', start: p[2] || '', end: p[3] || p[2] || '' }; });
    state.models = lines('models').map(function (l) { var p = l.split('|'); return { name: p[0] || '', role: p[1] || '优秀学生', score: +p[2] || 0, emoji: p[3] || '🌟' }; });
    state.fun = lines('fun').map(function (l) { var p = l.split('|'); return { subject: p[0] || '其他', title: p[1] || '任务', total: +p[2] || 45, done: +p[3] || 0, unfinished: p[4] || '' }; });
    var periodsBox = $('#periodsList');
    if (periodsBox) state.periods = collectPeriods();
    var styleBox = $('#moduleStyleList');
    if (styleBox) collectModuleStyles();
  }
  function set(k, v) { var el = $('[data-key="' + k + '"]'); if (el) el.value = v == null ? '' : v; }
  function fillForm() {
    set('className', state.className); set('slogan', state.slogan); set('quote', state.quote);
    set('termStart', state.termStart || '');
    set('countdownTitle', state.countdown.title); set('countdownDate', state.countdown.date);
    // 一周课表回填：新结构用 weeklySchedule；旧数据把 schedule 填到周一~周五作初始参考
    var ws = state.weeklySchedule;
    if (!ws || !Object.keys(ws).length) {
      ws = {}; for (var w = 1; w <= 5; w++) ws[w] = state.schedule || [];
    }
    for (var d = 1; d <= 7; d++) {
      set('schedule' + d, (ws[d] || []).map(function (c) { return [c.subject, c.start, c.end].join('|'); }).join('\n'));
    }
    var hw = []; state.homework.forEach(function (h) { h.items.forEach(function (it) { hw.push([h.subject, it.title, it.detail].join('|')); }); });
    set('homework', hw.join('\n'));
    set('duty', state.duty.map(function (d) { return [d.task, d.names].join('|'); }).join('\n'));
    set('notices', state.announcements.map(function (a) { return [a.title, a.text, a.accent].join('|'); }).join('\n'));
    set('leaves', (state.leaves || []).map(function (l) { return [l.name, l.reason, l.start, l.end === l.start ? '' : l.end].join('|'); }).join('\n'));
    set('models', state.models.map(function (m) { return [m.name, m.role, m.score, m.emoji].join('|'); }).join('\n'));
    set('fun', state.fun.map(function (f) { return [f.subject, f.title, f.total, f.done, f.unfinished].join('|'); }).join('\n'));
    renderPeriods();
    renderChips(); renderBackgroundSettings(); renderModuleStyles(); renderShout(); renderShoutStyle(); renderHome();
  }

  /* ---------- 保存 / 读取 ---------- */
  async function save() {
    try {
      serialize();
      await CloudAPI.saveBoard(state, session);
      sync('已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      toast('已同步到大屏');
      return true;
    } catch (e) { sync('保存失败'); toast('保存失败：' + e.message); return false; }
  }
  async function load() {
    try {
      var row = await CloudAPI.loadBoard();
      if (row && row.data && Object.keys(row.data).length) state = Object.assign(createDefaultState(), row.data);
      else state = CloudAPI.blankState();
      // 老数据迁移：只有 schedule 时用其课表填充周一~周五，不沿用默认示范课表
      if (!state.weeklySchedule || !Object.keys(state.weeklySchedule).length) {
        var seed = (state.schedule && state.schedule.length) ? state.schedule : [], ws = {};
        for (var wd = 1; wd <= 7; wd++) ws[wd] = wd <= 5 ? seed.slice() : [];
        state.weeklySchedule = ws;
      }
      if (!state.leaves) state.leaves = [];
      if (state.termStart == null) state.termStart = '';
      if (state.transparentMode == null) {
        state.transparentMode = true;
        if (!state.customBackground && (!state.wallpaper || state.wallpaper === 'gradient')) state.wallpaper = 'bgmint';
      }
      if (typeof state.customBackground !== 'string') state.customBackground = '';
      if (state.moduleOrder && state.moduleOrder.indexOf('leave') < 0) {
        var li = state.moduleOrder.indexOf('attention');
        state.moduleOrder.splice(li >= 0 ? li : state.moduleOrder.length, 0, 'leave');
      }
      state.attendance = state.attendance || {};
      if (!state.schoolSchedule || typeof state.schoolSchedule !== 'object') state.schoolSchedule = {};
      fillForm(); renderStudents(); renderDims(); renderLog(); renderManageLists(); renderStats(); renderAttendance();
      previewSchoolSchedule(state.schoolSchedule);
      sync(row && row.updated_at ? '已同步 · ' + new Date(row.updated_at).toLocaleString('zh-CN', { hour12: false }) : '云端暂无数据，修改后点保存初始化');
      return true;
    } catch (e) { sync('读取失败：' + e.message); toast('读取失败：' + e.message); return false; }
  }

  /* ---------- 工作台 ---------- */
  function renderHome() {
    $('#heroClass').textContent = state.className || '班级';
    $('#heroSlogan').textContent = state.slogan || '今天也要元气满满';
    $('#stStudents').textContent = state.students.length;
    $('#stGroups').textContent = state.groups.length;
    $('#stPoints').textContent = state.students.reduce(function (a, s) { return a + (s.points || 0); }, 0);
    var today = dayKey();
    $('#stToday').textContent = (state.events || []).filter(function (e) { return e.date === today; }).length;
    var evs = (state.events || []).slice(0, 6);
    $('#homeFeed').innerHTML = evs.length ? evs.map(function (e) {
      return '<div class="feed-row"><div class="feed-avatar">' + esc(initials(e.name)) + '</div>' +
        '<div class="feed-main"><span class="feed-name">' + esc(e.name) + '</span> <span class="feed-label">' + esc(e.label) + '</span></div>' +
        '<span class="feed-time">' + esc(e.time || '') + '</span>' +
        '<span class="delta ' + (e.delta >= 0 ? 'plus' : 'minus') + '">' + (e.delta > 0 ? '+' : '') + e.delta + '</span></div>';
    }).join('') : '<div class="empty">还没有点评记录，去「行为点评」添加第一条吧</div>';
  }

  /* ---------- 喊话 ---------- */
  function renderShout() {
    var quick = $('#shoutQuick');
    if (quick && !quick.dataset.done) {
      quick.innerHTML = QUICK_SHOUTS.map(function (t) { return '<button type="button" data-quick="' + esc(t) + '">' + esc(t) + '</button>'; }).join('');
      quick.dataset.done = '1';
    }
    var hist = $('#shoutHistory');
    if (!hist) return;
    var list = (state.shoutHistory || []).slice(0, 8);
    hist.innerHTML = list.length ? list.map(function (h) {
      return '<div class="h-row"><span class="h-time">' + esc(h.time || '') + '</span><span>' + esc(h.text || '') + '</span></div>';
    }).join('') : '<div class="empty">还没有喊话记录</div>';
  }
  /* ---------- 喊话弹窗样式（模板 + 背景色） ---------- */
  var SHOUT_PRESET_COLORS = ['#103f34', '#8a1c1c', '#123a63', '#eef7f2', '#3d2f18', '#4a2c70', '#1f1f1f', '#fdf3e3'];
  function renderShoutStyle() {
    if (!state.shoutStyle || typeof state.shoutStyle !== 'object') state.shoutStyle = { template: 'classic', bgColor: '' };
    var tplBox = $('#shoutTpls');
    if (tplBox && !tplBox.dataset.done) {
      tplBox.innerHTML = Object.keys(window.SHOUT_TEMPLATES).map(function (k) {
        var t = window.SHOUT_TEMPLATES[k];
        return '<button type="button" class="tpl-chip" data-tpl="' + k + '">' +
          '<span class="tpl-dot" style="background:' + t.bg + '"></span>' +
          '<span><b>' + t.name + '</b><small>' + t.desc + '</small></span></button>';
      }).join('');
      tplBox.dataset.done = '1';
    }
    var colorBox = $('#shoutColors');
    if (colorBox && !colorBox.dataset.done) {
      colorBox.innerHTML = SHOUT_PRESET_COLORS.map(function (c) {
        return '<button type="button" class="color-dot" data-color="' + c + '" title="' + c + '" style="background:' + c + '"></button>';
      }).join('');
      colorBox.dataset.done = '1';
    }
    syncShoutStyleUI();
  }
  function syncShoutStyleUI() {
    var cfg = state.shoutStyle;
    $$('.tpl-chip').forEach(function (b) { b.classList.toggle('active', b.dataset.tpl === cfg.template); });
    $$('.color-dot').forEach(function (b) { b.classList.toggle('active', (b.dataset.color || '').toLowerCase() === (cfg.bgColor || '').toLowerCase()); });
    var picker = $('#shoutBgColor');
    if (picker) picker.value = cfg.bgColor || (window.SHOUT_TEMPLATES[cfg.template] || window.SHOUT_TEMPLATES.classic).bg;
    var cur = $('#shoutStyleCur');
    if (cur) {
      var s = window.resolveShoutStyle ? window.resolveShoutStyle(state) : null;
      cur.textContent = '当前：' + (s ? s.name : cfg.template) + (cfg.bgColor ? ' · 自定义色 ' + cfg.bgColor : ' · 模板默认色');
    }
  }
  async function saveShoutStyle() {
    try {
      await CloudAPI.saveBoard(state, session);
      sync('喊话样式已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      toast('样式已保存，下次喊话生效');
    } catch (e) { toast('保存失败：' + e.message); }
  }

  async function sendShoutText(text, opts) {
    text = (text || '').trim();
    if (!text) { toast('请先输入喊话内容'); return false; }
    opts = opts || {};
    var duration = opts.duration || +($('#shoutDuration').value) || 12;
    var speak = opts.speak == null ? $('#shoutSpeak').checked : opts.speak;
    var voice = opts.voice || (($('#shoutVoice') && $('#shoutVoice').value) || 'xiaoxiao');
    var voiceSpeed = opts.voiceSpeed || +($('#shoutSpeed').value) || 4;
    var now = new Date();
    var prevShout = state.shout;
    var prevHistory = (state.shoutHistory || []).slice();
    var id = 'shout_' + now.getTime() + '_' + Math.floor(Math.random() * 1000);
    state.shout = {
      id: id, text: text, from: (session && session.user && (session.user.name || session.user.email)) || (access && access.displayName) || '班主任',
      duration: duration, speak: speak, voice: voice, voiceSpeed: voiceSpeed, createdAt: now.toISOString()
    };
    state.shoutHistory = state.shoutHistory || [];
    state.shoutHistory.unshift({ time: now.toTimeString().slice(0, 5), text: text });
    state.shoutHistory = state.shoutHistory.slice(0, 30);
    try {
      await CloudAPI.saveBoard(state, session);
      sync('喊话已发送 · ' + now.toLocaleTimeString('zh-CN', { hour12: false }));
      renderShout(); toast('📢 已喊话到大屏');
      return true;
    } catch (e) {
      state.shout = prevShout; state.shoutHistory = prevHistory;
      toast('喊话失败：' + e.message); return false;
    }
  }
  function sendShout() {
    var text = $('#shoutText').value;
    sendShoutText(text).then(function (ok) {
      if (ok) { $('#shoutText').value = ''; $('#shoutCount').textContent = '0'; }
    });
  }

  /* ---------- 行为点评 ---------- */
  function renderStudents() {
    var q = ($('#searchStu').value || '').trim();
    var list = state.students.filter(function (s) { return !q || s.name.indexOf(q) >= 0 || String(s.no).indexOf(q) >= 0; });
    $('#stuGrid').innerHTML = list.map(function (s) {
      return '<button class="stu' + (selectedStudents.has(s.id) ? ' on' : '') + '" data-id="' + esc(s.id) + '">' + esc(s.name) + '</button>';
    }).join('') || '<div class="empty">没有匹配的学生，或还没有添加学生</div>';
    $('#selTip').textContent = '已选 ' + selectedStudents.size + ' 人';
  }
  function renderDims() {
    $('#dimChips').innerHTML = state.dims.map(function (d) {
      return '<button class="chip' + (activeDim === d ? ' active' : '') + '" data-dim="' + esc(d) + '">' + esc(d) + '</button>';
    }).join('');
    renderBehaviors();
  }
  function renderBehaviors() {
    var list = (state.behaviors[activeDim] || []).filter(function (b) { return scoreMode === 'plus' ? b.value > 0 : b.value < 0; });
    $('#behaviorChips').innerHTML = list.map(function (b, i) {
      return '<button class="chip" data-bi="' + i + '">' + esc(b.label) + ' ' + (b.value > 0 ? '+' : '') + b.value + '</button>';
    }).join('') || '<span class="hint">该分类下暂无' + (scoreMode === 'plus' ? '加分' : '扣分') + '细则，可在「班级管理 → 行为细则」添加</span>';
  }
  function renderLog() {
    $('#recentLog').innerHTML = (state.events || []).slice(0, 12).map(function (e) {
      return '<div class="log-row"><span class="log-time">' + esc(e.time || '') + '</span><span>' + esc(e.name) + ' · ' + esc(e.label) + '</span>' +
        '<span class="log-delta ' + (e.delta >= 0 ? 'plus' : 'minus') + '">' + (e.delta > 0 ? '+' : '') + e.delta + '</span></div>';
    }).join('') || '<div class="empty">暂无流水</div>';
  }
  async function applyScore(behavior) {
    if (!selectedStudents.size) { toast('请先选择学生'); return; }
    var delta = behavior ? behavior.value : (scoreMode === 'plus' ? 1 : -1);
    var label = behavior ? behavior.label : (($('#reason').value || '').trim() || (scoreMode === 'plus' ? '自定义加分' : '自定义扣分'));
    var nowScore = new Date();
    var time = nowScore.toTimeString().slice(0, 5);
    var dayIdx = (nowScore.getDay() + 6) % 7;
    var names = [];
    state.students.forEach(function (s) {
      if (!selectedStudents.has(s.id)) return;
      s.points = (s.points || 0) + delta;
      if (delta > 0) s.positive = (s.positive || 0) + delta; else s.negative = (s.negative || 0) + Math.abs(delta);
      s.dim[activeDim] = (s.dim[activeDim] || 0) + delta;
      s.trend = s.trend || [0, 0, 0, 0, 0, 0, 0]; s.trend[dayIdx] = (s.trend[dayIdx] || 0) + delta;
      state.groups.forEach(function (g) { if (g.members.indexOf(s.name) >= 0) g.points = (g.points || 0) + delta; });
      state.events.unshift({ time: time, date: dayKey(nowScore), idx: dayIdx, name: s.name, label: label, delta: delta, dim: activeDim });
      names.push(s.name);
    });
    state.weekNet = state.weekNet || [0, 0, 0, 0, 0, 0, 0];
    state.weekNet[dayIdx] = (state.weekNet[dayIdx] || 0) + delta * names.length;
    selectedStudents.clear();
    renderStudents(); renderLog(); renderHome(); renderStats();
    var scored = await save();
    if (scored) toast(names.length + ' 人已' + (delta > 0 ? '加' : '扣') + Math.abs(delta) + '分 · ' + label);
  }
  async function undoLast() {
    var e = state.events[0];
    if (!e) { toast('没有可撤销的记录'); return; }
    state.students.forEach(function (s) {
      if (s.name !== e.name) return;
      s.points -= e.delta;
      if (e.delta > 0) s.positive = Math.max(0, (s.positive || 0) - e.delta);
      else s.negative = Math.max(0, (s.negative || 0) - Math.abs(e.delta));
      s.dim[e.dim] = (s.dim[e.dim] || 0) - e.delta;
      var idx = typeof e.idx === 'number' ? e.idx : 6;
      if (s.trend) s.trend[idx] = (s.trend[idx] || 0) - e.delta;
      state.groups.forEach(function (g) { if (g.members.indexOf(s.name) >= 0) g.points -= e.delta; });
    });
    var undoIdx = typeof e.idx === 'number' ? e.idx : 6;
    state.weekNet[undoIdx] = (state.weekNet[undoIdx] || 0) - e.delta;
    state.events.shift();
    renderLog(); renderHome(); renderStats();
    if (await save()) toast('已撤销：' + e.name + ' ' + (e.delta > 0 ? '+' : '') + e.delta);
  }

  /* ---------- 统计 ---------- */
  /* E4：考勤统计。state.attendance 结构：{ 'YYYY-MM-DD': { studentId: 'present|late|leave|absent' } } */
  function renderAttendanceStats() {
    var panel = $('#attStatPanel');
    if (!panel) return;
    panel.hidden = false;
    var days = +($('#attStatRange').value || 7);
    var att = state.attendance || {};
    var students = state.students || [];
    var statuses = { present: '出勤', late: '迟到', leave: '请假', absent: '旷课' };
    var dates = Object.keys(att).sort().filter(function (d) {
      var t = new Date(d + 'T00:00:00').getTime();
      return t >= Date.now() - days * 86400000;
    }).slice(-days);
    var totals = { present: 0, late: 0, leave: 0, absent: 0 };
    var perStudent = {};
    students.forEach(function (st) { perStudent[st.id] = { present: 0, late: 0, leave: 0, absent: 0 }; });
    dates.forEach(function (d) {
      Object.keys(att[d] || {}).forEach(function (sid) {
        var v = att[d][sid];
        if (!statuses[v]) return;
        totals[v]++;
        if (perStudent[sid]) perStudent[sid][v]++;
      });
    });
    var totalRecords = dates.length * students.length;
    var attended = totals.present + totals.late;
    var rate = totalRecords ? Math.round(attended / totalRecords * 100) : 0;
    $('#attStatDays').textContent = '已登记 ' + dates.length + ' 天 · 应到 ' + totalRecords + ' 人次';
    $('#attStatSummary').innerHTML =
      '<div class="inline-form" style="gap:14px;flex-wrap:wrap">' +
      '<span class="att-chip">出勤率 <b>' + rate + '%</b></span>' +
      '<span class="att-chip">实到 ' + attended + '</span>' +
      '<span class="att-chip">请假 ' + totals.leave + '</span>' +
      '<span class="att-chip">旷课 ' + totals.absent + '</span>' +
      '<span class="att-chip">迟到 ' + totals.late + '</span></div>';
    var rows = students.map(function (st) {
      var c = perStudent[st.id] || { present: 0, late: 0, leave: 0, absent: 0 };
      var n = c.present + c.late + c.leave + c.absent;
      var r = n ? Math.round((c.present + c.late) / n * 100) : 0;
      return '<div class="rank-row"><div class="rank-avatar">' + esc(initials(st.name)) + '</div>' +
        '<div class="rank-main"><div class="rank-name">' + esc(st.name) + '</div>' +
        '<div class="rank-bar"><i style="width:' + r + '%"></i></div></div>' +
        '<div class="rank-val">' + r + '%</div></div>';
    }).join('');
    $('#attStatList').innerHTML = rows || '<div class="empty">暂无考勤记录，请先在「教学工具 → 考勤登记」标记</div>';
  }
  function renderStats() {
    var type = ($('#statSeg .active') || {}).dataset ? $('#statSeg .active').dataset.stat : 'person';
    var max = 1, rows = [];
    var dimPanel = $('#dimPanel');
    if (dimPanel) dimPanel.hidden = type !== 'dim';
    var attPanel = $('#attStatPanel');
    if (attPanel) attPanel.hidden = type !== 'att';
    if (type === 'att') { renderAttendanceStats(); return; }
    if (type === 'person') {
      var ss = state.students.slice().sort(function (a, b) { return (b.points || 0) - (a.points || 0); });
      max = Math.max.apply(null, ss.map(function (s) { return s.points || 0; }).concat([1]));
      rows = ss.slice(0, 20).map(function (s, i) {
        return rankRow(i, initials(s.name), s.name, '学号 ' + (s.no || '-'), s.points || 0, max);
      });
    } else if (type === 'group') {
      var gs = state.groups.slice().sort(function (a, b) { return (b.points || 0) - (a.points || 0); });
      max = Math.max.apply(null, gs.map(function (g) { return g.points || 0; }).concat([1]));
      rows = gs.map(function (g, i) {
        return rankRow(i, '组', g.name, g.members.length + ' 人', g.points || 0, max);
      });
    } else {
      var avgs = state.dims.map(function (d) {
        return state.students.length ? state.students.reduce(function (a, s) { return a + (s.dim[d] || 0); }, 0) / state.students.length : 0;
      });
      var dimMax = Math.max.apply(null, avgs.concat([1]));
      rows = state.dims.map(function (d, i) {
        return '<div class="rank-row"><div class="rank-avatar">' + esc(initials(d)) + '</div><div class="rank-main">' +
          '<div class="rank-name">' + esc(d) + '</div><div class="rank-bar"><i style="width:' + Math.max(0, Math.min(100, Math.round((avgs[i] / dimMax) * 100))) + '%"></i></div></div>' +
          '<div class="rank-val">' + avgs[i].toFixed(1) + '</div></div>';
      }).join('');
      renderDimRadar(avgs, dimMax);
    }
    $('#statList').innerHTML = rows.join('') || '<div class="empty">暂无数据</div>';
    var net = state.weekNet || [0, 0, 0, 0, 0, 0, 0];
    var mx = Math.max.apply(null, net.map(function (x) { return Math.abs(x); }).concat([1]));
    $('#trendBox').innerHTML = net.map(function (v, i) {
      var h = Math.max(4, Math.round(Math.abs(v) / mx * 100));
      return '<div class="trend-col"><div class="trend-bar" style="height:' + h + '%"></div><div class="trend-lab">' + ['一','二','三','四','五','六','日'][i] + '</div></div>';
    }).join('');
  }
  function renderDimRadar(avgs, dimMax) {
    var host = $('#dimRadar');
    if (!host) return;
    var n = state.dims.length || 1, cx = 115, cy = 104, r = 68;
    function pt(i, ratio) {
      var a = -Math.PI / 2 + i * Math.PI * 2 / n;
      return [cx + Math.cos(a) * r * ratio, cy + Math.sin(a) * r * ratio];
    }
    function poly(ratio) {
      return state.dims.map(function (_, i) { return pt(i, ratio).join(','); }).join(' ');
    }
    var grid = [0.25, 0.5, 0.75, 1].map(function (t) {
      return '<polygon points="' + poly(t) + '" fill="none" stroke="#dce4f0" stroke-width="1"/>';
    }).join('');
    var axes = state.dims.map(function (_, i) {
      var p = pt(i, 1);
      return '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="#e6ecf5" stroke-width="1"/>';
    }).join('');
    var ratios = avgs.map(function (v) { return Math.max(0.04, Math.min(1, v / (dimMax || 1))); });
    var points = ratios.map(function (v, i) { return pt(i, v); });
    var dots = points.map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3" fill="#3f8dff"/>'; }).join('');
    var labels = state.dims.map(function (d, i) {
      var a = -Math.PI / 2 + i * Math.PI * 2 / n;
      var x = cx + Math.cos(a) * 88, y = cy + Math.sin(a) * 88;
      var anchor = Math.cos(a) > 0.3 ? 'start' : (Math.cos(a) < -0.3 ? 'end' : 'middle');
      var label = (state.dimShort && state.dimShort[i]) || d.slice(0, 2);
      return '<text x="' + x + '" y="' + (y + 4) + '" text-anchor="' + anchor + '" font-size="11" fill="#71809b">' + esc(label) + '</text>';
    }).join('');
    host.innerHTML = '<svg viewBox="0 0 230 210">' + grid + axes +
      '<polygon points="' + points.map(function (p) { return p.join(','); }).join(' ') + '" fill="#e9f2ff" fill-opacity=".85" stroke="#3f8dff" stroke-width="2"/>' +
      dots + labels + '</svg>';
    var legend = $('#dimLegend');
    if (legend) legend.innerHTML = state.dims.map(function (d, i) {
      return '<span>' + esc(d) + ' <b>' + avgs[i].toFixed(1) + '</b></span>';
    }).join('');
  }
  function rankRow(i, avatar, name, sub, val, max) {
    var cls = i < 3 ? ' top' + (i + 1) : '';
    return '<div class="rank-row"><div class="rank-no' + cls + '">' + (i + 1) + '</div>' +
      '<div class="rank-avatar">' + esc(avatar) + '</div><div class="rank-main"><div class="rank-name">' + esc(name) + '</div>' +
      '<div class="rank-sub">' + esc(sub) + '</div><div class="rank-bar"><i style="width:' + Math.max(0, Math.min(100, Math.round((val / max) * 100))) + '%"></i></div></div>' +
      '<div class="rank-val">' + val + '</div></div>';
  }

  /* ---------- 主题 / 透明模式 / 背景图 ---------- */
  function cssForAttr(css) { return String(css || '').replace(/"/g, '&quot;'); }
  function wallpaperCss(k) {
    var c = WALLPAPERS[k] && WALLPAPERS[k].css;
    return (c && c !== 'none') ? c : 'linear-gradient(135deg,#eef3fa,#cfdcef)';
  }
  function renderChips() {
    $('#themeChips').innerHTML = Object.keys(THEMES).map(function (k) {
      var t = THEMES[k];
      var dot = '<i class="chip-dot" style="background:linear-gradient(135deg,' + t.a + ',' + t.c + ')"></i>';
      return '<button class="chip' + (state.theme === k ? ' active' : '') + '" data-theme="' + k + '">' + dot + t.name + (t.light ? ' ·浅' : '') + '</button>';
    }).join('');
    $('#wallChips').innerHTML = Object.keys(WALLPAPERS).map(function (k) {
      var active = (state.wallpaper === k && !state.customBackground);
      return '<button class="chip bg-chip' + (active ? ' active' : '') + '" data-wall="' + k + '" title="' + WALLPAPERS[k].name + '">' +
        '<i class="bg-thumb" style="background-image:' + cssForAttr(wallpaperCss(k)) + '"></i>' + WALLPAPERS[k].name + '</button>';
    }).join('');
  }
  function renderBackgroundSettings() {
    var toggle = $('#transparentMode');
    if (toggle) toggle.checked = !!state.transparentMode;
    var gallery = $('#bgGallery');
    if (gallery) {
      // 用户确认：内置背景图全部移除，只保留上传自定义图片与透明玻璃模式
      gallery.innerHTML = state.customBackground
        ? '<button type="button" class="bg-item active" data-custombg="1" title="点击替换我的图片">' +
          '<i class="bg-thumb" style="background-image:url(&quot;' + state.customBackground + '&quot;)"></i>我的图片</button>'
        : '<span class="hint">未设置自定义图片。可在下方上传，或开启透明玻璃模式透出桌面。</span>';
    }
    var label = $('#customBgState');
    if (label) label.textContent = state.customBackground ? '已设置（点击缩略图可替换）' : '未设置';
  }
  // 上传图片压到 1920×1080 内并转 JPEG，避免整份班务数据被大图撑爆
  function compressBackgroundImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type || '')) return reject(new Error('请选择图片文件'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片解析失败')); };
        img.onload = function () {
          var scale = Math.min(1, 1920 / (img.width || 1920), 1080 / (img.height || 1080));
          var w = Math.max(1, Math.round((img.width || 1920) * scale));
          var h = Math.max(1, Math.round((img.height || 1080) * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var data = canvas.toDataURL('image/jpeg', 0.82);
          if (data.length > 900000) data = canvas.toDataURL('image/jpeg', 0.66);
          resolve(data);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // 板块显示勾选 + 标题颜色/字号
  function renderModuleStyles() {
    var box = $('#moduleStyleList');
    if (!box) return;
    state.moduleStyles = state.moduleStyles || {};
    var hidden = state.hiddenModules || [];
    box.innerHTML = MODULES.map(function (m) {
      var st = state.moduleStyles[m.key] || { titleColor: '', titleSize: 0 };
      var shown = hidden.indexOf(m.key) < 0;
      return '<div class="module-style-item" data-ms="' + m.key + '">' +
        '<label class="module-style-head"><input type="checkbox" data-ms-show="' + m.key + '"' + (shown ? ' checked' : '') + '><span>' + esc(m.label) + '</span></label>' +
        '<div class="module-style-fields">' +
          '<label>标题颜色<input type="color" data-ms-color="' + m.key + '" value="' + (st.titleColor || '#ffffff') + '"' + (!st.titleColor ? ' data-empty="1"' : '') + '></label>' +
          '<label>字号px<input class="ms-size" type="number" min="12" max="60" data-ms-size="' + m.key + '" value="' + (st.titleSize || '') + '" placeholder="默认"></label>' +
        '</div>' +
      '</div>';
    }).join('');
  }
  function collectModuleStyles() {
    var styles = {};
    var hidden = [];
    MODULES.forEach(function (m) {
      var showEl = $('[data-ms-show="' + m.key + '"]');
      var colorEl = $('[data-ms-color="' + m.key + '"]');
      var sizeEl = $('[data-ms-size="' + m.key + '"]');
      if (showEl && !showEl.checked) hidden.push(m.key);
      var color = '';
      if (colorEl && !colorEl.getAttribute('data-empty')) color = (colorEl.value || '').trim();
      var size = sizeEl ? (parseInt(sizeEl.value, 10) || 0) : 0;
      styles[m.key] = { titleColor: color, titleSize: size };
    });
    state.hiddenModules = hidden;
    state.moduleStyles = styles;
  }

  /* ---------- 教学工具：点名 / 计时 / 考勤 ---------- */
  function renderAttendance() {
    $('#attDate').textContent = todayKey;
    var rec = (state.attendance || {})[todayKey] || {};
    var counts = { present: 0, late: 0, leave: 0, absent: 0 };
    Object.keys(rec).forEach(function (k) { if (counts[rec[k]] != null) counts[rec[k]]++; });
    $('#attSummary').innerHTML = '<span class="att-chip">出勤 ' + counts.present + '</span><span class="att-chip">迟到 ' + counts.late +
      '</span><span class="att-chip">请假 ' + counts.leave + '</span><span class="att-chip">缺勤 ' + counts.absent + '</span>';
    var q = ($('#attSearch').value || '').trim();
    var list = state.students.filter(function (s) { return !q || s.name.indexOf(q) >= 0; });
    $('#attGrid').innerHTML = list.map(function (s) {
      var st = rec[s.id];
      return '<button class="stu' + (selectedAtt.has(s.id) ? ' on' : '') + '" data-id="' + esc(s.id) + '">' + esc(s.name) +
        (st ? '<div style="font-size:10px;opacity:.7">' + ({ present: '出勤', late: '迟到', leave: '请假', absent: '缺勤' }[st] || '') + '</div>' : '') + '</button>';
    }).join('') || '<div class="empty">暂无学生</div>';
  }
  function rollTick() {
    var list = state.students;
    if (!list.length) return;
    rollNameText = list[Math.floor(Math.random() * list.length)].name;
    $('#rollName').textContent = rollNameText;
  }
  function startRoll() {
    if (rollTimer) return;
    $('#rollStart').textContent = '点名中…';
    rollTimer = setInterval(rollTick, 70);
  }
  function stopRoll() {
    if (!rollTimer) return;
    clearInterval(rollTimer); rollTimer = null;
    $('#rollStart').textContent = '开始点名';
    $('#rollSub').textContent = rollNameText ? '本次点到：' + rollNameText : '';
  }
  function fmtTimer(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function startTimer() {
    if (timerHandle) return;
    timerLeft = Math.max(1, Math.min(120, +$('#timerMin').value || 5)) * 60;
    $('#timerNum').textContent = fmtTimer(timerLeft);
    timerHandle = setInterval(function () {
      timerLeft--;
      $('#timerNum').textContent = fmtTimer(Math.max(0, timerLeft));
      if (timerLeft <= 0) {
        clearInterval(timerHandle); timerHandle = null;
        toast('倒计时结束');
        if ($('#timerSpeak').checked) sendShoutText('倒计时结束，请同学们注意时间。', { speak: true, duration: 8 });
      }
    }, 1000);
  }
  function stopTimer() { if (timerHandle) { clearInterval(timerHandle); timerHandle = null; } }
  function resetTimer() {
    stopTimer();
    timerLeft = Math.max(1, Math.min(120, +$('#timerMin').value || 5)) * 60;
    $('#timerNum').textContent = fmtTimer(timerLeft);
  }

  /* ---------- 班级管理：学生 / 小组 / 细则 ---------- */
  function newStudent(name, no) {
    var dim = {}; state.dims.forEach(function (d) { dim[d] = 0; });
    return { id: 'S' + Date.now() + Math.floor(Math.random() * 100), no: +no || state.students.length + 1, name: name, points: 0, positive: 0, negative: 0, dim: dim, trend: [0, 0, 0, 0, 0, 0, 0] };
  }
  function renderManageLists() {
    // 学生
    var ss = state.students.slice().sort(function (a, b) { return (a.no || 0) - (b.no || 0); });
    $('#stuCount').textContent = '共 ' + ss.length + ' 人';
    $('#stuManageList').innerHTML = ss.map(function (s) {
      return '<div class="m-row"><div class="m-no">' + esc(s.no || '-') + '</div><div class="m-name">' + esc(s.name) + '</div>' +
        '<div class="m-pts">' + (s.points || 0) + ' 分</div><div class="m-ops">' +
        '<button data-rename-stu="' + esc(s.id) + '">改名</button><button class="del" data-del-stu="' + esc(s.id) + '">删除</button></div></div>';
    }).join('') || '<div class="empty">还没有学生，请在上方添加</div>';
    // 小组
    $('#groupManageList').innerHTML = state.groups.map(function (g, gi) {
      var checks = state.students.map(function (s) {
        return '<label><input type="checkbox" data-gmember="' + gi + '" data-stu="' + esc(s.id) + '"' + (g.members.indexOf(s.name) >= 0 ? ' checked' : '') + ' />' + esc(s.name) + '</label>';
      }).join('');
      return '<div class="m-row" style="display:block"><div class="m-row" style="border:0;padding:0">' +
        '<div class="m-name">' + esc(g.name) + '</div><div class="m-pts">' + (g.points || 0) + ' 分</div><div class="m-ops">' +
        '<button data-rename-group="' + gi + '">改名</button><button class="del" data-del-group="' + gi + '">删除</button></div></div>' +
        '<div class="group-members">' + (checks || '<span class="hint">暂无学生</span>') + '</div></div>';
    }).join('') || '<div class="empty">还没有小组，请在上方添加</div>';
    // 行为细则
    var sel = $('#ruleDim');
    if (!sel.options.length) {
      sel.innerHTML = state.dims.map(function (d) { return '<option value="' + esc(d) + '">' + esc(d) + '</option>'; }).join('');
      sel.value = activeDim;
    }
    var rows = [];
    state.dims.forEach(function (d) {
      (state.behaviors[d] || []).forEach(function (b, i) {
        rows.push('<div class="rule-row"><span class="rule-cat">' + esc(d) + '</span><span class="rule-label">' + esc(b.label) + '</span>' +
          '<span class="rule-val ' + (b.value >= 0 ? 'plus' : 'minus') + '">' + (b.value > 0 ? '+' : '') + b.value + '</span>' +
          '<button class="mini" data-del-rule="' + esc(d) + '|' + i + '">删除</button></div>');
      });
    });
    $('#ruleList').innerHTML = rows.join('') || '<div class="empty">暂无细则</div>';
    renderQuotes();
    renderLauncherCfg();
    renderToolCfg();
  }

  /* E8：悬浮球宫格自定义。列表与 launcher-hub.js 的 MODULES 保持一致；
     status!=='ok' 的项不可勾选（防越权添加未实现入口）。 */
  // 用户拍板：5 项不做已删除；文件传输 M8-I 起可用。
  var LAUNCHER_MODULES = [
    { id:'screen', name:'班级大屏', status:'ok' }, { id:'files', name:'文件传输', status:'ok' },
    { id:'exam', name:'考试时钟', status:'ok' }, { id:'teacherMsg', name:'老师留言', status:'ok' },
    { id:'settings', name:'系统设置', status:'ok' }, { id:'attend', name:'学生考勤', status:'ok' },
    { id:'clock', name:'桌面时钟', status:'ok' }, { id:'timer', name:'计时器', status:'ok' },
    { id:'schedule', name:'班级课表', status:'ok' }, { id:'random', name:'随机抽取', status:'ok' },
    { id:'affairs', name:'学生班务', status:'ok' }
  ];
  function launcherCfg() {
    state.launcherConfig = state.launcherConfig || {};
    var c = state.launcherConfig;
    c.order = Array.isArray(c.order) ? c.order.slice() : LAUNCHER_MODULES.map(function (m) { return m.id; });
    c.hidden = Array.isArray(c.hidden) ? c.hidden.slice() : [];
    return c;
  }
  function renderLauncherCfg() {
    var host = $('#launcherList'); if (!host) return;
    var c = launcherCfg();
    host.innerHTML = c.order.map(function (id, i) {
      var m = LAUNCHER_MODULES.filter(function (x) { return x.id === id; })[0];
      if (!m) return '';
      var off = c.hidden.indexOf(id) >= 0;
      return '<div class="rule-row"><label class="rule-label" style="flex:1">' +
        '<input type="checkbox" data-launcher-on="' + esc(id) + '"' + (off ? '' : ' checked') +
        (m.status !== 'ok' ? ' disabled' : '') + ' /> ' + esc(m.name) +
        (m.status !== 'ok' ? ' <span class="hint">（未实现，固定灰显）</span>' : '') + '</label>' +
        '<button class="mini" data-launcher-up="' + i + '">↑</button>' +
        '<button class="mini" data-launcher-down="' + i + '">↓</button></div>';
    }).join('');
  }

  /* E7：教师寄语库渲染与维护（与大屏轮播共用 state.quotes） */
  var quoteSuggestIdx = 0;
  /* 工具调用配置：后续新增工具只需在此配置，大屏悬浮球「工具调用」自动同步 */
  function toolList() {
    if (!Array.isArray(state.toolShortcuts)) state.toolShortcuts = [];
    return state.toolShortcuts;
  }
  function renderToolCfg() {
    var host = $('#toolList'); if (!host) return;
    host.innerHTML = toolList().map(function (t, i) {
      var act = { builtin: '内置', page: '后台页面', url: '外部链接' }[t.action] || t.action;
      return '<div class="rule-row"><span class="rule-cat">' + esc(t.icon || '🔧') + '</span>' +
        '<span class="rule-label" style="flex:1">' + esc(t.name) + ' <span class="hint">· ' + esc(act) + ' · ' + esc(t.value || '') + '</span></span>' +
        '<button class="mini" data-tool-del="' + i + '">删除</button></div>';
    }).join('') || '<div class="empty">未配置，使用默认工具清单</div>';
  }
  function renderQuotes() {
    var host = $('#quoteList'); if (!host) return;
    var list = state.quotes || [];
    host.innerHTML = list.length ? list.map(function (q, i) {
      var text = typeof q === 'string' ? q : (q.text || '');
      var cat = typeof q === 'string' ? '自定义' : (q.category || '自定义');
      return '<div class="rule-row"><span class="rule-cat">' + esc(cat) + '</span>' +
        '<span class="rule-label" style="flex:1">' + esc(text) + '</span>' +
        '<button class="mini" data-del-quote="' + i + '">删除</button></div>';
    }).join('') : '<div class="empty">暂无寄语，大屏「每日寄语」不会显示</div>';
    renderQuoteSuggest();
  }
  function renderQuoteSuggest() {
    var host = $('#quoteSuggest'); if (!host || !window.QUOTE_SUGGESTIONS) return;
    var cat = ($('#quoteCat').value || '学习激励');
    var pool = window.QUOTE_SUGGESTIONS[cat] || window.QUOTE_SUGGESTIONS['学习激励'];
    host.querySelector('span').textContent = pool[quoteSuggestIdx % pool.length];
  }

  /* ---------- 课表拖拽导入（M8-I） ----------
     支持：CSV/Excel/TXT/JSON 自动解析成当前班一周课表；图片走本地 OCR 识别整张年级课表。
     文件解析结果先预览，确认后才覆盖 schedule1~7；图片 OCR 结果自动保存到 schoolSchedule 并同步大屏。 */
  var scheduleImport = null;
  var DAY_NAMES = ['周一','周二','周三','周四','周五','周六','周日',
    '星期一','星期二','星期三','星期四','星期五','星期六','星期日',
    'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  function dayIndexOf(label) {
    var s = String(label || '').trim();
    for (var i = 0; i < DAY_NAMES.length; i++) if (s.indexOf(DAY_NAMES[i]) >= 0) return (i % 7) + 1;
    if (/^\d$/.test(s) && +s >= 1 && +s <= 7) return +s;
    return 0;
  }
  /* M8-I 本地 OCR：识别整张课表图片（多班 × 周一~周五 × 节次）。
     策略：先放大图片提升小字识别率，再用 Tesseract 的 word bbox 定位：
     - 表头「星期一~五」定位 5 天，表头数字 1~7 定位节次；
     - 左侧「七(1)/八(2)…」定位班级行；
     - 单元格内上行是科目、下行是教师姓名，用 y 相对班级中心 + 字号筛掉教师姓名。 */
  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('图片读取失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('图片解码失败')); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  async function ocrScheduleImage(file) {
    if (typeof Tesseract === 'undefined') throw new Error('OCR 引擎未加载，请刷新页面');
    var img = window.createImageBitmap ? await createImageBitmap(file) : await loadImageElement(file);
    var iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight;
    var scale = Math.min(3, Math.max(2, 1800 / (iw || 1800)));
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(iw * scale); canvas.height = Math.round(ih * scale);
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
    if (!blob) throw new Error('图片预处理失败');
    var url = URL.createObjectURL(blob);
    var worker = null;
    try {
      worker = await Tesseract.createWorker('chi_sim', 1, {
        workerPath: 'vendor/tesseract-worker.min.js',
        corePath: 'vendor/tess-core/',   // 本地核心（离线可用）
        langPath: 'vendor/',             // 本地 chi_sim.traineddata.gz
        gzip: true
      });
      // 必须请求 blocks 输出，ret.data.words 才带 bbox
      var ret = await worker.recognize(url, {}, { blocks: true });
      var words = (ret.data && ret.data.words) || [];
      if (!words.length) throw new Error('未识别到文字，请换用更清晰的课表图片');
      return parseOcrWords(words, canvas.width, canvas.height);
    } finally {
      if (worker) { try { await worker.terminate(); } catch (e) {} }
      URL.revokeObjectURL(url);
    }
  }
  var OCR_SUBJECT_TOKENS = [
    '道德与法治','综合实践活动','信息技术','体育与健康','心理健康',
    '语文','数学','英语','物理','化学','生物','政治','历史','地理','科学',
    '体育','音乐','美术','班会','自习','阅读','书法','劳动','活动'
  ];
  var OCR_SUBJECT_FIX = {
    '通文':'语文','逢文':'语文','诵文':'语文','造文':'语文','荣文':'语文',
    '荣造':'数学','敦学':'数学','敷学':'数学','英诵':'英语','英造':'英语','英通':'英语',
    '体健':'体育','佛健':'体育','软健':'体育'
  };
  function cleanOcrSubject(text) {
    var s = String(text || '').replace(/\s/g, '').replace(/[，。、：:；;|（）()\[\]【】"'“”·—-]/g, '');
    if (OCR_SUBJECT_FIX[s]) return OCR_SUBJECT_FIX[s];
    var hit = null;
    OCR_SUBJECT_TOKENS.forEach(function (t) { if (!hit && s.indexOf(t) >= 0) hit = t; });
    if (hit) return hit;
    s = s.replace(/[0-9]/g, '');
    if (s.length < 2 || s.length > 6 || /老师|教师|班主任/.test(s)) return '';
    return s;
  }
  function ocrSubjectScore(text) {
    var s = String(text || '');
    return OCR_SUBJECT_TOKENS.some(function (t) { return s === t; }) ? 10 : (OCR_SUBJECT_TOKENS.some(function (t) { return s.indexOf(t) >= 0; }) ? 8 : 1);
  }
  function medianOf(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    return a[Math.floor(a.length / 2)];
  }
  function parseOcrWords(words, imageWidth, imageHeight) {
    imageWidth = +imageWidth || 2000; imageHeight = +imageHeight || 1000;
    var items = words.map(function (w) {
      var b = w.bbox || {};
      var x0 = +b.x0 || 0, y0 = +b.y0 || 0, x1 = +b.x1 || x0, y1 = +b.y1 || y0;
      return { text: String(w.text || '').replace(/\s/g, ''), x0: x0, y0: y0, x1: x1, y1: y1,
        cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, h: Math.max(6, y1 - y0) };
    }).filter(function (w) { return w.text; });
    if (!items.length) return { school: {}, days: {} };
    var medianH = medianOf(items.map(function (w) { return w.h; })) || 12;

    // 1) 表头：星期一~五 → 5 个列中心
    var CN_WEEK = '一二三四五六日';
    var dayLabel = {};
    items.forEach(function (w) {
      if (w.cy > imageHeight * 0.42) return;
      var m = /星期([一二三四五六日])|周([一二三四五六日])/.exec(w.text);
      if (!m) return;
      var d = CN_WEEK.indexOf(m[1] || m[2]) + 1;
      if (d >= 1 && d <= 5 && (!dayLabel[d] || w.cy < dayLabel[d].cy)) dayLabel[d] = w;
    });
    var dayKeys = Object.keys(dayLabel).map(Number).sort(function (a, b) { return a - b; });
    var dayCenters = {};
    if (dayKeys.length >= 2) {
      var first = dayLabel[dayKeys[0]].cx, last = dayLabel[dayKeys[dayKeys.length - 1]].cx;
      var step = (last - first) / (dayKeys.length - 1);
      for (var d0 = 1; d0 <= 5; d0++) dayCenters[d0] = first + (d0 - dayKeys[0]) * step;
    } else {
      // 表头「星期X」常被切碎；用左侧班级列右缘推定 5 个等宽天列
      var leftEdge = items.filter(function (w) { return w.x1 < imageWidth * 0.06 && w.cy > headerY; });
      var labelRight = leftEdge.length ? Math.max.apply(null, leftEdge.map(function (w) { return w.x1; })) : imageWidth * 0.04;
      var tableLeft = labelRight + medianH * 0.3;
      for (var d1 = 1; d1 <= 5; d1++) dayCenters[d1] = tableLeft + (d1 - 0.5) * (imageWidth - tableLeft) / 5;
    }
    var bounds = [0, 0, 0, 0, 0, imageWidth];
    var dayStep = (dayCenters[5] - dayCenters[1]) / 4;
    bounds[0] = Math.max(0, dayCenters[1] - dayStep / 2);
    for (var d2 = 1; d2 <= 4; d2++) bounds[d2] = (dayCenters[d2] + dayCenters[d2 + 1]) / 2;

    // 2) 表头数字 1~7 → 每天的节次中心（缺数字时按均分兜底）
    var headerY = Math.min.apply(null, Object.keys(dayLabel).map(function (k) { return dayLabel[k].cy; }));
    if (!isFinite(headerY)) headerY = imageHeight * 0.08;
    var headerBottom = headerY + imageHeight * 0.12;
    var periodCenters = {};
    for (var d3 = 1; d3 <= 5; d3++) {
      var nums = {};
      items.forEach(function (w) {
        if (w.cy <= headerY || w.cy > headerBottom || w.cx <= bounds[d3 - 1] || w.cx >= bounds[d3]) return;
        if (!/^[1-7]$/.test(w.text)) return;
        var n = +w.text;
        if (!nums[n]) nums[n] = w;
      });
      var centers = [];
      for (var n1 = 1; n1 <= 7; n1++) centers[n1] = nums[n1] ? nums[n1].cx : 0;
      var count = centers.filter(Boolean).length;
      if (count >= 5) periodCenters[d3] = centers;
    }
    Object.keys(periodCenters).forEach(function (day) {
      var c = periodCenters[day], steps = [];
      for (var n = 2; n <= 7; n++) {
        if (c[n] && c[n - 1] && c[n] <= c[n - 1]) c[n] = 0; // OCR 偶发把竖线读成数字
        if (c[n] && c[n - 1]) steps.push(c[n] - c[n - 1]);
      }
      var step = medianOf(steps) || (bounds[day] - bounds[day - 1]) / 7;
      for (var n3 = 1; n3 <= 7; n3++) {
        if (c[n3]) continue;
        var prev = 0, next = 0;
        for (var a = n3 - 1; a >= 1; a--) if (c[a]) { prev = a; break; }
        for (var b2 = n3 + 1; b2 <= 7; b2++) if (c[b2]) { next = b2; break; }
        c[n3] = prev ? c[prev] + (n3 - prev) * step
          : (next ? c[next] - (next - n3) * step : bounds[day - 1] + (n3 - 0.5) * step);
      }
    });

    // 3) 左侧班级行：七(1)/八(2)/九(3)…
    var rowTol = Math.max(8, medianH * 0.75);
    var leftItems = items.filter(function (w) { return w.cx <= bounds[0] + rowTol * 2 && w.cy > headerBottom; });
    var groups = [];
    leftItems.forEach(function (w) {
      var g = groups.filter(function (x) { return Math.abs(x.cy - w.cy) < rowTol; })[0];
      if (!g) { g = { cy: w.cy, words: [] }; groups.push(g); }
      g.words.push(w); g.cy = (g.cy * (g.words.length - 1) + w.cy) / g.words.length;
    });
    var CN_NUM = { '一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9 };
    var CN_GRADE = { '兀':'九', '丸':'九' };
    var classRows = [];
    groups.forEach(function (g) {
      g.words.sort(function (a, b) { return a.x0 - b.x0; });
      var line = g.words.map(function (w) { return w.text; }).join('');
      // OCR 常把「七(1)」读成「七C」，把「3」读成 s；按表格左列顺序兼容
      var gm = /([七八九兀丸])/.exec(line);
      if (!gm) return;
      var rest = line.slice(gm.index + 1);
      var nm = /[（(C\[]?\s*([1-9一二三四五六七八九sS])/.exec(rest);
      var num = nm ? (CN_NUM[nm[1]] || (/[sS]/.test(nm[1]) ? 3 : +nm[1])) : 1;
      if (!num || num < 1 || num > 9) return;
      classRows.push({ name: (CN_GRADE[gm[1]] || gm[1]) + '(' + num + ')', cy: g.cy });
    });
    if (!classRows.length) return { school: {}, days: {} };
    var ys = classRows.map(function (r) { return r.cy; }).sort(function (a, b) { return a - b; });
    var diffs = [];
    for (var i = 1; i < ys.length; i++) diffs.push(ys[i] - ys[i - 1]);
    var rowH = medianOf(diffs) || medianH * 1.5;
    var lastY = ys[ys.length - 1];

    // 4) 课程词：按班级行 / 星期 / 节次入格；同格文字合并后再识别科目（OCR 常把「语文」切成两词）
    var cells = {}, buckets = {};
    items.forEach(function (w) {
      if (w.cx < bounds[0] || w.cy <= headerBottom || w.cy > lastY + rowH * 0.75) return;
      var cls = null, bestDy = Infinity;
      classRows.forEach(function (r) {
        var dy = Math.abs(w.cy - r.cy);
        if (dy < bestDy && dy <= rowH * 0.6) { bestDy = dy; cls = r; }
      });
      if (!cls) return;
      if (w.cy > cls.cy + rowH * 0.06 || w.h < rowH * 0.20) return;
      var day = 0;
      for (var k = 1; k <= 5; k++) { if (w.cx < bounds[k]) { day = k; break; } }
      if (!day) return;
      var period = 0;
      if (periodCenters[day]) {
        var best = Infinity;
        for (var n2 = 1; n2 <= 7; n2++) {
          var c = periodCenters[day][n2]; if (!c) continue;
          var dx = Math.abs(w.cx - c);
          if (dx < best) { best = dx; period = n2; }
        }
      } else {
        var frac = (w.cx - bounds[day - 1]) / Math.max(1, bounds[day] - bounds[day - 1]);
        period = Math.min(7, Math.max(1, Math.floor(frac * 7) + 1));
      }
      if (!period || /^[|\[\]【】]$/.test(w.text)) return;
      var key = cls.name + '#' + day + '#' + period;
      (buckets[key] = buckets[key] || []).push(w);
    });

    var school = {};
    classRows.forEach(function (r) {
      school[r.name] = { 1: [], 2: [], 3: [], 4: [], 5: [] };
      for (var dd = 1; dd <= 5; dd++) school[r.name][dd] = new Array(7).fill('');
    });
    Object.keys(buckets).forEach(function (key) {
      var p = key.split('#'), cls = school[p[0]], day = +p[1], period = +p[2];
      var arr = buckets[key].slice().sort(function (a, b) { return a.x0 - b.x0; });
      var text = arr.map(function (w) { return w.text; }).join('');
      var subject = cleanOcrSubject(text);
      if (!cls || !cls[day] || period < 1 || period > 7 || !subject) return;
      var score = ocrSubjectScore(subject) + (arr.some(function (w) { return w.h >= rowH * 0.26; }) ? 2 : 0);
      var cellKey = cls.name + '#' + day + '#' + period;
      if (!cells[cellKey] || score > cells[cellKey].score) cells[cellKey] = { text: subject, score: score };
      cls[day][period - 1] = subject;
    });
    var firstClass = classRows[0].name;
    return { school: school, days: schoolToDays(school[firstClass]) };
  }
  function findClassInSchool(school, name) {
    if (!school) return null;
    if (name && school[name]) return { name: name, days: schoolToDays(school[name]) };
    var first = Object.keys(school)[0];
    return first ? { name: first, days: schoolToDays(school[first]) } : null;
  }
  function schoolToDays(entry) {
    var days = {}, periods = window.DEFAULT_PERIODS || [];
    for (var d = 1; d <= 5; d++) {
      days[d] = (entry && entry[d] || []).map(function (sub, i) {
        return String(sub || '').trim();
      }).filter(Boolean).map(function (sub, i) {
        var p = periods[i] || { start: '08:00', end: '08:40' };
        return sub + '|' + p.start + '|' + p.end;
      });
    }
    return days;
  }
  function previewSchoolSchedule(school) {
    var host = $('#schoolSchedulePanel'); if (!host) return;
    var classes = Object.keys(school || {});
    if (!classes.length) { host.hidden = true; return; }
    host.hidden = false;
    var html = classes.map(function (cls) {
      var days = '';
      for (var d = 1; d <= 5; d++) {
        var list = (school[cls][d] || []).map(function (x) { return String(x || '').trim(); }).filter(Boolean);
        days += '<div class="school-preview-day"><b>' + DAY_NAMES[d - 1] + '</b><span>' +
          (list.length ? list.map(esc).join('、') : '—') + '</span></div>';
      }
      return '<div class="school-preview-row"><b class="school-preview-class">' + esc(cls) + '</b><div class="school-preview-days">' + days + '</div></div>';
    }).join('');
    $('#schoolScheduleContent').innerHTML = html;
  }

  function parseScheduleText(text) {
    // 输出 {1:[line...], ...7:[line...]}；行格式：科目|开始|结束
    var result = {}; var day = 0;
    var lines = String(text || '').split(/\r\n?|\n/);
    lines.forEach(function (raw) {
      var line = String(raw || '').trim(); if (!line) return;
      var d = dayIndexOf(line);
      // 仅当整行是"周X"标题（不含竖线）时才切换天
      if (d && line.indexOf('|') < 0 && line.length <= 8) { day = d; return; }
      var parts = line.split(/[|｜\t,，]/).map(function (x) { return String(x || '').trim(); }).filter(Boolean);
      if (!parts.length) return;
      var target = day || 1;
      var entry;
      if (parts.length >= 3 && /^\d{1,2}:\d{2}$/.test(parts[1])) {
        entry = parts[0] + '|' + parts[1] + '|' + parts[2];
      } else if (parts.length === 1) {
        // 只有科目，按默认作息匹配节次
        var p = (window.DEFAULT_PERIODS || [])[result[target] ? result[target].length : 0];
        entry = parts[0] + '|' + (p ? p.start + '|' + p.end : '08:00|08:40');
      } else {
        entry = parts.join('|');
      }
      result[target] = result[target] || [];
      result[target].push(entry);
    });
    return result;
  }
  function rowsToText(rows) {
    return (rows || []).map(function (r) {
      return (r || []).map(function (c) {
        var s = String(c == null ? '' : c).trim();
        return s;
      }).join('|');
    }).join('\n');
  }
  function previewSchedule(data) {
    scheduleImport = data;
    var host = $('#scheduleImportPreview'); if (!host) return;
    var txt = '';
    for (var d = 1; d <= 7; d++) {
      if ((data[d] || []).length) txt += DAY_NAMES[d - 1] + '：\n' + data[d].join('\n') + '\n\n';
    }
    $('#scheduleImportText').textContent = txt || '（未识别到课程，请检查文件格式）';
    host.hidden = false;
  }
  async function importScheduleFile(file) {
    try {
      var name = file.name || '';
      var data = null;
      if (/\.json$/i.test(name)) {
        var obj = JSON.parse(await file.text());
        data = obj && obj.weeklySchedule ? parseScheduleText(rowsToText(
          Object.keys(obj.weeklySchedule).map(function (d) {
            return [DAY_NAMES[(+d - 1) % 7]].concat((obj.weeklySchedule[d] || []).map(function (c) {
              return [c.subject, c.start, c.end].join('|');
            }));
          }))) : parseScheduleText(await file.text());
      } else if (/\.(csv|xlsx|xls)$/i.test(name)) {
        var rows;
        if (/\.csv$/i.test(name)) {
          var buf = new Uint8Array(await file.arrayBuffer()); var text;
          try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
          catch (e) { text = new TextDecoder('gbk').decode(buf); }
          rows = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/).map(function (l) { return l.split(/[,\t;，]/); });
        } else {
          if (typeof XLSX === 'undefined') throw new Error('表格组件未加载');
          var wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
          rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
        }
        data = parseScheduleText(rowsToText(rows));
      } else if (/\.(txt|text)$/i.test(name)) {
        data = parseScheduleText(await file.text());
      } else if (/^image\//.test(file.type || '')) {
        // M8-I：本地 OCR 识别整张课表（多班），保存到 state.schoolSchedule 并同步大屏
        toast('正在识别课表图片（首次加载中文模型约需几秒）…');
        var result = await ocrScheduleImage(file);
        window.__schoolSchedule = result.school;
        state.schoolSchedule = result.school;
        var clsName = (state.className || '').trim();
        var hit = findClassInSchool(result.school, clsName);
        if (hit) previewSchedule(hit.days);
        previewSchoolSchedule(result.school);
        var saved = await save();
        toast(saved
          ? '识别完成：' + Object.keys(result.school).length + ' 个班级，已同步到大屏'
          : '识别完成，但同步失败，请检查云端连接后点保存');
        return;
      } else {
        data = parseScheduleText(await file.text());
      }
      previewSchedule(data || {});
    } catch (e) { toast('课表读取失败：' + e.message); }
  }

  /* ---------- 文件传输 ---------- */
  async function renderFiles() {
    var host = $('#fileList'); if (!host) return;
    try {
      var r = await CloudAPI.listFiles();
      var files = r.files || [];
      var cls = (window.__fileClasses = availableClasses());
      host.innerHTML = files.length ? files.map(function (f) {
        var opts = cls.map(function (c) {
          return '<option value="' + esc(c.board_key) + '">' + esc(c.class_name) + '</option>';
        }).join('');
        return '<div class="user-row"><div class="user-top"><span class="user-name">' + esc(f.name) + '</span>' +
          '<span class="user-id">' + (f.size / 1024).toFixed(1) + ' KB · ' + esc(f.from || '') + '</span></div>' +
          '<div class="user-actions"><select data-send-class="' + esc(f.id) + '">' + opts + '</select>' +
          '<button class="mini" data-send-file="' + esc(f.id) + '" data-send-name="' + esc(f.name) + '">下发到班级</button>' +
          '<button class="mini" style="color:#e05a5a" data-del-file="' + esc(f.id) + '">删除</button></div></div>';
      }).join('') : '<div class="empty">暂无文件，请先上传</div>';
    } catch (e) { host.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; }
  }

  /* ---------- 我的 ---------- */
  function renderProfile() {
    if (!access) return;
    var name = access.displayName || '班主任';
    $('#avatarLetter').textContent = initials(name);
    $('#profileName').textContent = name;
    var myClasses = availableClasses().map(function (c) { return c.class_name; }).join('、');
    var role = access.role === 'admin' ? '管理员 · 可管理所有班级'
      : (access.role === 'blocked' ? '账号已被移除'
      : (myClasses ? '班主任 · ' + myClasses : '待分配 · 尚未获得班级权限'));
    $('#profileRole').textContent = role;
    // 运维台入口按角色显示范围（班主任仅本班，管理员全部班级）
    var os = $('#opsScope'); if (os) os.textContent = access.role === 'admin' ? '全部班级' : '本班设备';
  }

  // 折叠屏 / 横屏模式：手动切换 + 手机横放自动适配
  function setFold(on, userSet) {
    var home = $('#iosHome'); if (!home) return;
    home.classList.toggle('fold', !!on);
    home.classList.toggle('portrait-lock', !on);
    var btn = $('#btnFold');
    if (btn) { btn.classList.toggle('on', !!on); btn.title = on ? '退出折叠屏 / 横屏模式' : '折叠屏 / 横屏模式'; }
    if (userSet) { try { localStorage.setItem('iosFoldMode', on ? '1' : '0'); } catch (e) {} }
  }
  (function () {
    var saved = null; try { saved = localStorage.getItem('iosFoldMode'); } catch (e) {}
    var landscape = window.matchMedia && window.matchMedia('(orientation:landscape) and (max-height:520px)').matches;
    setFold(saved === '1' || (saved === null && landscape), false);
  })();
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#btnFold')) return;
    var on = !$('#iosHome').classList.contains('fold');
    setFold(on, true);
  });
  window.addEventListener('orientationchange', function () {
    var saved = null; try { saved = localStorage.getItem('iosFoldMode'); } catch (e) {}
    if (saved !== null) return; // 用户手动设过就尊重手动值
    var landscape = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
    setFold(landscape, false);
  });
  /* ---------- iPhone 主屏（参照手机端交互，复用现有 goto 路由） ---------- */
  function iosTick() {
    var d = new Date();
    var hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
    var el = $('#iosSbTime'); if (el) el.textContent = hh + ':' + mm;
  }
  iosTick(); setInterval(iosTick, 20000);
  function showIosHome() {
    var sel = $('#classSelect');
    var cn = $('#iosClassName'); if (cn) cn.textContent = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '—';
    var w = $('#iosWho'); if (w && access) w.textContent = (access.displayName || '') + ' · ' + (access.role === 'admin' ? '管理员' : '班主任');
    // 主屏「班级与权限」图标仅在管理员可见，沿用 admin-only 权限类
    $('#iosHome .admin-only').forEach(function (el) { el.hidden = !(access && access.role === 'admin'); });
    $('#iosHome').hidden = false;
  }
  document.addEventListener('click', function (e) {
    var back = e.target.closest('#btnIosHome');
    if (back) { showIosHome(); return; }
    var app = e.target.closest('#iosHome [data-app-page]');
    if (app) { $('#iosHome').hidden = true; goto(app.dataset.appPage); return; }
    var ops = e.target.closest('#iosHome [data-app-ops]');
    if (ops) { window.open('ops-center.html', '_blank'); return; }
    var screen = e.target.closest('#iosHome [data-app-screen]');
    if (screen) { window.open(CloudAPI.boardUrl(), '_blank'); return; }
  });
  // 左右滑动 / 圆点翻页
  (function () {
    var box = $('#iosPages'); if (!box) return;
    var pgs = $('#iosPages .iospg'), dots = $('#iosDots i'), idx = 0, x0 = null;
    function show(n) {
      idx = Math.max(0, Math.min(pgs.length - 1, n));
      pgs.forEach(function (p, i) { p.classList.toggle('active', i === idx); });
      dots.forEach(function (d, i) { d.classList.toggle('on', i === idx); });
    }
    box.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (x0 == null) return;
      var dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 56) show(idx + (dx < 0 ? 1 : -1));
    }, { passive: true });
    dots.forEach(function (d, i) { d.addEventListener('click', function () { show(i); }); });
  })();
  /* ---------- 事件绑定 ---------- */
  $('#sideNav').addEventListener('click', function (e) {
    var b = e.target.closest('[data-page]'); if (!b) return;
    goto(b.dataset.page);
  });
  document.addEventListener('click', function (e) {
    var g = e.target.closest('[data-goto]');
    if (g) { goto(g.dataset.goto, g.dataset.mtab); return; }
    if (e.target.matches('[data-save]')) save();
    var th = e.target.closest('[data-theme]');
    if (th) { state.theme = th.dataset.theme; renderChips(); save(); return; }
    var w = e.target.closest('[data-wall]');
    if (w) { state.wallpaper = w.dataset.wall; state.customBackground = ''; renderChips(); renderBackgroundSettings(); save(); return; }
    var bg = e.target.closest('[data-bg]');
    if (bg) {
      state.wallpaper = bg.dataset.bg; state.customBackground = ''; state.transparentMode = true;
      renderChips(); renderBackgroundSettings(); save(); return;
    }
    if (e.target.closest('[data-custombg]')) { var up = $('#bgUpload'); if (up) up.click(); return; }
    if (e.target.closest('#clearBg')) {
      state.customBackground = ''; renderChips(); renderBackgroundSettings(); save(); toast('已清除自定义背景'); return;
    }
  });
  document.addEventListener('change', function (e) {
    if (!e.target) return;
    if (e.target.id === 'transparentMode') { state.transparentMode = !!e.target.checked; save(); return; }
    if (e.target.id === 'bgUpload') {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      compressBackgroundImage(f).then(function (dataUrl) {
        state.customBackground = dataUrl; state.transparentMode = true;
        renderChips(); renderBackgroundSettings(); save();
        toast('背景图片已添加并同步到大屏');
      }).catch(function (err) { toast('添加失败：' + err.message); });
    }
  });
  $('#manageTabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mtab]'); if (!b) return;
    switchManageTab(b.dataset.mtab); renderManageLists();
    if (b.dataset.mtab === 'layout') loadLayoutFrame();
  });
  // 板块布局：颜色被改动即视为显式指定（清除"留空"标记）；恢复默认标题样式
  var styleList = $('#moduleStyleList');
  if (styleList) {
    styleList.addEventListener('input', function (e) {
      if (e.target.matches('[data-ms-color]')) e.target.removeAttribute('data-empty');
    });
  }
  var resetStyles = $('#resetModuleStyles');
  if (resetStyles) resetStyles.addEventListener('click', function () {
    MODULES.forEach(function (m) { state.moduleStyles[m.key] = { titleColor: '', titleSize: 0 }; });
    renderModuleStyles();
    toast('标题样式已恢复默认，记得点保存同步大屏');
  });

  /* ---------- 可视化布局：教师端拖板块 → 草稿存本机 → 顶版本号写云端 ---------- */
  var LAYOUT_DRAFT_KEY = 'classScreenLayoutLocal_v1';
  function layoutStatus(text) { var el = $('#layoutStatus'); if (el) el.textContent = text || ''; }
  function layoutFrameUrl() { return CloudAPI.boardUrl(CloudAPI.getBoardKey()) + '&mode=layout&v=20261127offline1'; }
  function loadLayoutFrame() {
    var f = $('#layoutFrame'); if (!f) return;
    if (!f.getAttribute('src')) {
      f.src = layoutFrameUrl();
      layoutStatus('预览已载入 · 点右上角「编辑」后拖动板块');
    }
  }
  function readLayoutDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(LAYOUT_DRAFT_KEY) || 'null');
      return d && d.panelRects && typeof d.panelRects === 'object' ? d : null;
    } catch (e) { return null; }
  }
  async function saveLayoutToCloud(incoming) {
    if (!session) { toast('请先登录后台'); return; }
    // 预览点「✓ 完成」会直接把布局随消息传过来；外层按钮/草稿监听则回退读本机草稿
    var d = (incoming && incoming.panelRects) ? incoming : readLayoutDraft();
    if (!d || !d.panelRects) { toast('请先在预览里拖动板块并点「✓ 完成」'); return; }
    state.panelRects = d.panelRects;
    // 严格递增：压过云端旧版本、草稿版本和本机时间，确保大屏端一定判定为「云端更新」
    state.layoutVersion = Math.max(+d.version || 0, +state.layoutVersion || 0, Date.now()) + 1;
    var ok = await save();
    if (ok) {
      layoutStatus('已自动同步 · 大屏约 5 秒内应用新布局');
      // 回读确认：版本号确实写进云端才算成功，否则明确提示
      try {
        var row = await CloudAPI.loadBoard();
        var cv = row && row.data ? +row.data.layoutVersion || 0 : 0;
        if (cv < state.layoutVersion) layoutStatus('保存未生效，请检查网络后重试');
      } catch (e) {}
    }
  }
  function draftSignature(d) {
    if (!d || !d.panelRects) return '';
    try { return String(d.ts || d.version || '') + '|' + JSON.stringify(d.panelRects); } catch (e) { return ''; }
  }
  // 页面打开时已存在的草稿不自动保存，避免把历史草稿误推上云端
  var lastDraftSig = draftSignature(readLayoutDraft());
  var draftSaveTimer = null;
  var pullTimer = null;
  // 保险路径①：只要预览把草稿写进 localStorage（任何版本的预览代码都会写），就自动同步云端。
  // 不依赖 postMessage，避免预览 iframe 用到缓存旧脚本时通知丢失。
  function watchDraft() {
    var d = readLayoutDraft();
    var sig = draftSignature(d);
    if (!sig) { lastDraftSig = ''; return; }
    if (sig === lastDraftSig) return;
    lastDraftSig = sig;
    if (!session || !d.panelRects) return;
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(function () {
      layoutStatus('检测到新布局草稿，正在自动同步…');
      saveLayoutToCloud({ panelRects: d.panelRects, version: d.version });
    }, 400);
  }
  setInterval(watchDraft, 800);
  function reloadLayoutFrame() {
    var f = $('#layoutFrame'); if (!f) return;
    try { localStorage.removeItem(LAYOUT_DRAFT_KEY); } catch (e) {}
    f.src = layoutFrameUrl() + '&t=' + Date.now();
    layoutStatus('已从云端重新载入布局');
    toast('已放弃未保存的草稿');
  }
  var saveLayoutBtn = $('#layoutSaveCloud');
  if (saveLayoutBtn) saveLayoutBtn.addEventListener('click', saveLayoutToCloud);
  var reloadLayoutBtn = $('#layoutReload');
  if (reloadLayoutBtn) reloadLayoutBtn.addEventListener('click', reloadLayoutFrame);
  // 保险路径②：主动向预览请求当前布局并保存，绕开「完成」通知丢失的情况
  var pullLayoutBtn = $('#layoutPull');
  if (pullLayoutBtn) pullLayoutBtn.addEventListener('click', function () {
    var f = $('#layoutFrame');
    if (!f || !f.contentWindow) { toast('请先切到「板块布局」载入预览'); return; }
    layoutStatus('正在读取预览里的当前布局…');
    clearTimeout(pullTimer);
    pullTimer = setTimeout(function () { layoutStatus('读取超时 · 可点「保存布局到大屏」用草稿补存'); }, 5000);
    try { f.contentWindow.postMessage({ type: 'classScreenRequestLayout' }, location.origin); } catch (e) {}
  });
  // 保险路径③：预览的「完成」消息 / 主动请求响应 / 预览就绪。
  // 只校验同源，不比较 e.source 与 iframe.contentWindow——iframe 刷新后引用会变化导致误拦截。
  window.addEventListener('message', function (e) {
    if (!e || !e.data) return;
    if (e.origin && e.origin !== location.origin) return;
    var t = e.data.type;
    if (t === 'classScreenLayoutReady') { layoutStatus('预览已就绪 · 点右上角「编辑」拖动板块'); return; }
    if (t === 'classScreenLayoutEdited' || t === 'classScreenLayoutData') {
      clearTimeout(pullTimer);
      layoutStatus('收到新布局，正在同步到大屏…');
      saveLayoutToCloud({ panelRects: e.data.panelRects, version: e.data.version });
    }
  });
  // 一周课表：星期切换
  var dayTabs = $('#dayTabs');
  if (dayTabs) dayTabs.addEventListener('click', function (e) {
    var b = e.target.closest('[data-day]'); if (!b) return;
    $$('#dayTabs .day-tab').forEach(function (x) { x.classList.toggle('active', x === b); });
    $$('.day-pane').forEach(function (p) { p.classList.toggle('active', p.dataset.daypane === b.dataset.day); });
  });
  // 把当前选中这天的课复制到周一~周五
  var copyBtn = $('#copyScheduleToAll');
  if (copyBtn) copyBtn.addEventListener('click', function () {
    var active = $('#dayTabs .day-tab.active');
    var day = active ? active.dataset.day : '1';
    var src = $('[data-key="schedule' + day + '"]');
    var text = src ? src.value : '';
    for (var d = 1; d <= 5; d++) { var el = $('[data-key="schedule' + d + '"]'); if (el) el.value = text; }
    toast('已把' + (active ? active.textContent : '周一') + '的课复制到周一至周五，记得点保存');
  });
  // 上下课时间预设：可增删改，保存后快速添加课程自动套用
  function renderPeriods() {
    if (!state.periods || !state.periods.length) {
      state.periods = (window.DEFAULT_PERIODS || []).map(function (p) { return { name: p.name, start: p.start, end: p.end }; });
    }
    var box = $('#periodsList'); if (!box) return;
    box.innerHTML = state.periods.map(function (p, i) {
      return '<div class="period-row" data-pi="' + i + '">' +
        '<input class="p-name" value="' + esc(p.name) + '" placeholder="节次名" />' +
        '<input class="p-start" type="time" value="' + esc(p.start) + '" />' +
        '<span class="p-sep">—</span>' +
        '<input class="p-end" type="time" value="' + esc(p.end) + '" />' +
        '<button type="button" class="mini" data-pdel="' + i + '">删</button></div>';
    }).join('') || '<span class="hint">暂无节次，点「添加一节」开始</span>';
    refreshQuickPeriods();
  }
  function refreshQuickPeriods() {
    var sel = $('#quickPeriod'); if (!sel) return;
    sel.innerHTML = state.periods.map(function (p, i) {
      return '<option value="' + i + '">' + esc(p.name) + ' ' + p.start + '-' + p.end + '</option>';
    }).join('') || '<option value="">无节次</option>';
  }
  function collectPeriods() {
    var out = [];
    $$('#periodsList .period-row').forEach(function (r) {
      var name = (r.querySelector('.p-name').value || '').trim();
      var start = r.querySelector('.p-start').value, end = r.querySelector('.p-end').value;
      if (!name || !start || !end) return;
      out.push({ name: name, start: start, end: end });
    });
    return out;
  }
  $('#addPeriod').addEventListener('click', function () {
    state.periods = collectPeriods();
    state.periods.push({ name: '第' + (state.periods.length + 1) + '节', start: '08:00', end: '08:40' });
    renderPeriods();
  });
  $('#resetPeriods').addEventListener('click', async function () {
    if (!confirm('恢复默认作息？当前修改会被覆盖（不影响已填课程）。')) return;
    state.periods = (window.DEFAULT_PERIODS || []).map(function (p) { return { name: p.name, start: p.start, end: p.end }; });
    renderPeriods(); if (await save()) toast('已恢复默认作息');
  });
  $('#periodsList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-pdel]'); if (!b) return;
    state.periods = collectPeriods();
    state.periods.splice(+b.dataset.pdel, 1);
    renderPeriods();
  });
  // 快速添加课程：科目下拉可选可手动输入，节次时间自动套用
  $('#quickAddCourse').addEventListener('click', function () {
    if (!state.periods || !state.periods.length) { toast('请先设置节次时间'); return; }
    var subj = ($('#quickSubj').value || '').trim();
    if (!subj) { toast('请选择或输入科目'); return; }
    var p = state.periods[+($('#quickPeriod').value || 0)];
    if (!p) { toast('请先设置节次时间'); return; }
    var active = $('#dayTabs .day-tab.active');
    var day = active ? active.dataset.day : '1';
    var el = $('[data-key="schedule' + day + '"]');
    if (!el) return;
    var line = subj + '|' + p.start + '|' + p.end;
    el.value = (el.value ? el.value.replace(/\s+$/, '') + '\n' : '') + line;
    $('#quickSubj').value = '';
    toast('已添加到' + (active ? active.textContent : '周一') + '：' + line + '，记得点保存');
  });
  if ($('#attStatRange')) $('#attStatRange').addEventListener('change', renderAttendanceStats);
  $('#statSeg').addEventListener('click', function (e) {
    var b = e.target.closest('[data-stat]'); if (!b) return;
    $$('#statSeg button').forEach(function (x) { x.classList.toggle('active', x === b); });
    renderStats();
  });

  // 登录 / 注册
  function switchAuth(mode) {
    $$('.auth-tab').forEach(function (b) { b.classList.toggle('active', b.dataset.auth === mode); });
    $$('.auth-pane').forEach(function (p) { p.classList.toggle('active', p.dataset.authPane === mode); });
    msg('');
  }
  $$('.auth-tab').forEach(function (b) { b.addEventListener('click', function () { switchAuth(b.dataset.auth); }); });
  $('#toRegister').addEventListener('click', function () { switchAuth('register'); });
  $('#toLogin').addEventListener('click', function () { switchAuth('login'); });
  $('#toCode').addEventListener('click', function () { switchAuth('code'); });
  $('#codeToLogin').addEventListener('click', function () { switchAuth('login'); });
  // 短信验证码设置密码：兼容早期验证码创建、未设密码的账号
  $('#toResetPwd').addEventListener('click', function () { switchAuth('resetpwd'); });
  $('#resetToLogin').addEventListener('click', function () { switchAuth('login'); });
  $('#sendResetCode').addEventListener('click', async function () {
    msg(''); var phone = $('#resetPhone').value.trim();
    if (!/^1\d{10}$/.test(phone)) { msg('请输入正确的 11 位手机号'); return; }
    try {
      var r = await CloudAPI.sendPasswordResetCode(phone);
      resetOtp = { phone: phone, verificationId: r.verificationId };
      msg('验证码已发送，请在 5 分钟内输入');
    } catch (e) { msg(e.message); }
  });
  $('#resetSubmit').addEventListener('click', async function () {
    msg('');
    if (!resetOtp) { msg('请先获取验证码'); return; }
    if (resetOtp.phone !== $('#resetPhone').value.trim()) { msg('手机号已修改，请重新获取验证码'); return; }
    var code = $('#resetCode').value.trim();
    if (!code) { msg('请输入验证码'); return; }
    var pwd = $('#resetNewPwd').value;
    if (!pwd || pwd.length < 6) { msg('密码至少 6 位'); return; }
    if (pwd !== $('#resetNewPwd2').value) { msg('两次密码不一致'); return; }
    try {
      var resetPhone = resetOtp.phone;
      var v = await CloudAPI.verifyPasswordResetCode(resetOtp.verificationId, code);
      await CloudAPI.confirmPasswordReset(resetPhone, pwd, v.verificationToken);
      resetOtp = null;
      $('#resetNewPwd').value = ''; $('#resetNewPwd2').value = ''; $('#resetCode').value = '';
      switchAuth('login');
      $('#loginPhone').value = resetPhone;
      msg('密码设置成功，请用密码登录');
    } catch (e) { msg('设置失败：' + e.message); }
  });
  // 验证码登录：兼容早期用验证码创建、未设置密码的历史账号
  $('#sendCodeCode').addEventListener('click', async function () {
    msg(''); var phone = $('#codePhone').value.trim();
    if (!/^1\d{10}$/.test(phone)) { msg('请输入正确的 11 位手机号'); return; }
    try {
      var r = await CloudAPI.sendPhoneCode(phone);
      codeOtp = { phone: phone, verificationId: r.verificationId, isExistingUser: r.isExistingUser };
      msg('验证码已发送，请在 5 分钟内输入');
    } catch (e) { msg(e.message); }
  });
  // 登录按钮忙碌态：云端接口串行请求期间给出反馈，并防重复点击
  function loginBusy(btn, work) {
    if (!btn || btn.disabled) return;
    var old = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.innerHTML = '<span class="btn-spinner"></span><span>登录中…</span>';
    function restore() { btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = old; }
    Promise.resolve().then(work).then(
      restore,
      function (e) { restore(); msg(e.message || '登录失败'); }
    );
  }
  $('#codeLogin').addEventListener('click', function () {
    loginBusy(this, async function () {
      msg('');
      if (!codeOtp) { msg('请先获取验证码'); return; }
      if (codeOtp.phone !== $('#codePhone').value.trim()) { msg('手机号已修改，请重新获取验证码'); return; }
      var code = $('#codeCode').value.trim();
      if (!code) { msg('请输入验证码'); return; }
      // 已注册账号验证码直接登录；未注册账号走首次注册（需密码）
      if (codeOtp.isExistingUser) {
        session = await CloudAPI.verifyPhoneCode(codeOtp.phone, codeOtp.verificationId, true, code);
      } else {
        pendingOtp = codeOtp;
        switchAuth('register');
        $('#regPhone').value = codeOtp.phone;
        msg('该手机号尚未注册，请设置密码完成注册');
        return;
      }
      codeOtp = null; await afterLogin();
    });
  });
  $('#sendRegCode').addEventListener('click', async function () {
    msg(''); var phone = $('#regPhone').value.trim();
    if (!/^1\d{10}$/.test(phone)) { msg('请输入正确的 11 位手机号'); return; }
    try {
      var r = await CloudAPI.sendPhoneCode(phone);
      if (r.isExistingUser) { switchAuth('code'); $('#codePhone').value = phone; msg('该手机号已注册，请切换到「验证码登录」'); return; }
      pendingOtp = { phone: phone, verificationId: r.verificationId, isExistingUser: r.isExistingUser };
      msg('验证码已发送，请在 5 分钟内完成注册');
    } catch (e) { msg(e.message); }
  });
  $('#regSubmit').addEventListener('click', async function () {
    msg('');
    if (!pendingOtp) { msg('请先获取验证码'); return; }
    if (pendingOtp.phone !== $('#regPhone').value.trim()) { msg('手机号已修改，请重新获取验证码'); return; }
    var pwd = $('#regPassword').value;
    if (!pwd || pwd.length < 6) { msg('密码至少 6 位'); return; }
    if (pwd !== $('#regPassword2').value) { msg('两次密码不一致'); return; }
    var code = $('#regCode').value.trim();
    if (!code) { msg('请输入验证码'); return; }
    try {
      var wantedName = $('#regName').value.trim();
      session = await CloudAPI.verifyPhoneCode(pendingOtp.phone, pendingOtp.verificationId, false, code, pwd);
      registerName = wantedName;
      pendingOtp = null; await afterLogin();
    } catch (e) { msg(e.message); }
  });
  $('#pwdLogin').addEventListener('click', function () {
    loginBusy(this, async function () {
      msg('');
      session = await CloudAPI.signInWithPassword($('#loginPhone').value.trim(), $('#loginPassword').value);
      await afterLogin();
    });
  });
  $('#logout').addEventListener('click', async function () {
    await CloudAPI.signOut();
    session = null; access = null; allClasses = []; registerName = ''; pendingOtp = null; codeOtp = null;
    selectedStudents.clear(); selectedAtt.clear();
    state = createDefaultState(); state.attendance = {}; activeDim = state.dims[0];
    rollNameText = ''; $('#rollSub').textContent = ''; stopTimer();
    fillForm();
    $('#loginPassword').value = '';
    $('#appView').hidden = true; $('#authView').hidden = false; switchAuth('login');
  });
  // 待分配卡片里的退出入口：复用侧边栏同一套退出逻辑
  var noAccessLogout = $('#noAccessLogout');
  if (noAccessLogout) noAccessLogout.addEventListener('click', function () { $('#logout').click(); });
  $('#openScreen').addEventListener('click', function () { window.open(CloudAPI.boardUrl(), '_blank'); });
  $('#openScreen2').addEventListener('click', function () { window.open(CloudAPI.boardUrl(), '_blank'); });
  // 直达独立运维台（同一登录态/localStorage token，班主任仅本班，管理员全部）
  function openOpsCenter() { window.open('ops-center.html', '_blank'); }
  if ($('#openOps')) $('#openOps').addEventListener('click', openOpsCenter);
  if ($('#openOps2')) $('#openOps2').addEventListener('click', openOpsCenter);
  // E9：手机端录入入口（同一站点下的 mobile.html，手机浏览器打开即可扫码/输地址访问）
  if ($('#openMobile')) $('#openMobile').addEventListener('click', function () {
    window.open('mobile.html', '_blank');
  });
  // 同步到大屏：强制把当前设置写库并递增版本号，大屏几秒内探测到即全量刷新。
  // 大屏已改为"版本号变化才刷新"，所以这里只负责制造一次真实变更即可。
  var syncBtn = $('#btnSyncScreen');
  if (syncBtn) syncBtn.addEventListener('click', async function () {
    if (!session || !access) { toast('请先登录'); return; }
    syncBtn.classList.add('busy');
    await save(); // save() 自身已提示"已同步到大屏"；写库即递增 rev，大屏几秒内自动刷新
    syncBtn.classList.remove('busy');
  });
  $('#changeName').addEventListener('click', async function () {
    if (!session || !access) { toast('请先登录'); return; }
    var cur = access.displayName || '';
    var name = prompt('请输入新的姓名（最多 20 个字）', cur);
    if (name === null) return;
    name = name.trim();
    if (!name) { toast('姓名不能为空'); return; }
    if (name === cur) { toast('姓名未变化'); return; }
    try {
      var saved = await CloudAPI.updateMyName(session, name);
      access.displayName = saved;
      applyAccessUI();
      renderProfile();
      toast('姓名已更新为「' + saved + '」');
    } catch (e) { toast('修改失败：' + e.message); }
  });
  $('#changePwd').addEventListener('click', async function () {
    var oldPwd = prompt('请输入当前密码'); if (oldPwd === null) return;
    var newPwd = prompt('请输入新密码（至少 6 位）'); if (newPwd === null) return;
    if (!newPwd || newPwd.length < 6) { toast('新密码至少 6 位'); return; }
    if (newPwd !== prompt('请再输入一次新密码')) { toast('两次输入不一致，已取消'); return; }
    try { await CloudAPI.changePassword(oldPwd, newPwd); toast('密码已修改，请用新密码登录'); }
    catch (e) { toast('修改失败：' + e.message); }
  });
  $('#classSelect').addEventListener('change', async function (e) {
    var prevKey = CloudAPI.getBoardKey();
    var nextKey = e.target.value;
    var label = e.target.selectedOptions[0] ? e.target.selectedOptions[0].text : '该班级';
    stopTimer();
    CloudAPI.setBoardKey(nextKey);
    // 布局草稿是教师机本机存的，换班级必须丢弃，否则会把 A 班布局存到 B 班
    try { localStorage.removeItem(LAYOUT_DRAFT_KEY); } catch (e) {}
    var layoutFrame = $('#layoutFrame');
    if (layoutFrame && layoutFrame.getAttribute('src')) layoutFrame.removeAttribute('src');
    state = createDefaultState(); state.attendance = {};
    selectedStudents.clear(); selectedAtt.clear();
    rollNameText = ''; $('#rollSub').textContent = '';
    var ok = await load();
    if (ok === false) { CloudAPI.setBoardKey(prevKey); await load(); toast('切换班级失败，已恢复原班级'); return; }
    toast('已切换到 ' + label);
  });

  // 喊话
  $('#shoutText').addEventListener('input', function () { $('#shoutCount').textContent = ($('#shoutText').value || '').length; });
  $('#shoutText').addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendShout(); } });
  $('#shoutQuick').addEventListener('click', function (e) {
    var b = e.target.closest('[data-quick]'); if (!b) return;
    $('#shoutText').value = b.dataset.quick; $('#shoutCount').textContent = b.dataset.quick.length;
  });
  $('#shoutSend').addEventListener('click', sendShout);
  // 喊话样式：模板切换 / 预设色 / 自定义色 / 保存
  var tplBoxEl = $('#shoutTpls');
  if (tplBoxEl) tplBoxEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tpl]'); if (!b) return;
    state.shoutStyle.template = b.dataset.tpl;
    state.shoutStyle.bgColor = ''; // 换模板回到模板默认色，避免上一个模板的颜色串味
    syncShoutStyleUI();
  });
  var colorBoxEl = $('#shoutColors');
  if (colorBoxEl) colorBoxEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-color]'); if (!b) return;
    state.shoutStyle.bgColor = b.dataset.color;
    syncShoutStyleUI();
  });
  var bgPicker = $('#shoutBgColor');
  if (bgPicker) bgPicker.addEventListener('input', function () {
    state.shoutStyle.bgColor = this.value;
    syncShoutStyleUI();
  });
  var styleSaveBtn = $('#shoutStyleSave');
  if (styleSaveBtn) styleSaveBtn.addEventListener('click', saveShoutStyle);

  // 点评
  $('#searchStu').addEventListener('input', renderStudents);
  $('#selectAllStu').addEventListener('click', function () {
    var q = ($('#searchStu').value || '').trim();
    state.students.forEach(function (s) { if (!q || s.name.indexOf(q) >= 0 || String(s.no).indexOf(q) >= 0) selectedStudents.add(s.id); });
    renderStudents();
  });
  $('#clearStu').addEventListener('click', function () { selectedStudents.clear(); renderStudents(); });
  $('#stuGrid').addEventListener('click', function (e) {
    var b = e.target.closest('[data-id]'); if (!b) return;
    if (selectedStudents.has(b.dataset.id)) selectedStudents.delete(b.dataset.id); else selectedStudents.add(b.dataset.id);
    renderStudents();
  });
  $('.score-mode').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mode]'); if (!b) return;
    scoreMode = b.dataset.mode;
    $$('.mode').forEach(function (x) { x.classList.toggle('active', x === b); });
    renderBehaviors();
  });
  $('#dimChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-dim]'); if (!b) return;
    activeDim = b.dataset.dim; renderDims();
  });
  $('#behaviorChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-bi]'); if (!b) return;
    var list = (state.behaviors[activeDim] || []).filter(function (x) { return scoreMode === 'plus' ? x.value > 0 : x.value < 0; });
    applyScore(list[+b.dataset.bi]);
  });
  $('#submitScore').addEventListener('click', function () { applyScore(null); });
  $('#undoLast').addEventListener('click', undoLast);

  // 工具
  $('#rollStart').addEventListener('click', startRoll);
  $('#rollStop').addEventListener('click', stopRoll);
  $('#rollShout').addEventListener('click', function () {
    if (!rollNameText) { toast('请先点名'); return; }
    sendShoutText('本次点到：' + rollNameText + '，请回答问题。');
  });
  $('#timerStart').addEventListener('click', startTimer);
  $('#timerPause').addEventListener('click', stopTimer);
  $('#timerReset').addEventListener('click', resetTimer);
  $('#attSearch').addEventListener('input', renderAttendance);
  $('#attAll').addEventListener('click', function () { state.students.forEach(function (s) { selectedAtt.add(s.id); }); renderAttendance(); });
  $('#attNone').addEventListener('click', function () { selectedAtt.clear(); renderAttendance(); });
  $('#attGrid').addEventListener('click', function (e) {
    var b = e.target.closest('[data-id]'); if (!b) return;
    if (selectedAtt.has(b.dataset.id)) selectedAtt.delete(b.dataset.id); else selectedAtt.add(b.dataset.id);
    renderAttendance();
  });
  $$('.att-btn').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      if (!selectedAtt.size) { toast('请先选择学生'); return; }
      state.attendance = state.attendance || {};
      var rec = state.attendance[todayKey] = state.attendance[todayKey] || {};
      selectedAtt.forEach(function (id) { rec[id] = btn.dataset.att; });
      renderAttendance(); if (await save()) toast('已标记 ' + selectedAtt.size + ' 人');
    });
  });
  $('#attSave').addEventListener('click', save);

  // 学生管理
  $('#addStu').addEventListener('click', async function () {
    var name = ($('#newStuName').value || '').trim();
    if (!name) { toast('请输入学生姓名'); return; }
    state.students.push(newStudent(name, $('#newStuNo').value));
    $('#newStuName').value = ''; $('#newStuNo').value = '';
    renderManageLists(); renderStudents(); renderHome(); renderStats(); if (await save()) toast('已添加学生');
  });
  $('#batchAddStu').addEventListener('click', async function () {
    var text = ($('#batchStu').value || '').trim();
    if (!text) { toast('请填写批量名单'); return; }
    var added = 0;
    text.split('\n').forEach(function (l) {
      var p = l.trim().split('|'); var name = (p[0] || '').trim(); if (!name) return;
      state.students.push(newStudent(name, p[1] || state.students.length + 1)); added++;
    });
    $('#batchStu').value = '';
    renderManageLists(); renderStudents(); renderHome(); renderStats(); if (await save()) toast('已导入 ' + added + ' 名学生');
  });
  // 表格导入学生名单：支持 .xlsx/.xls/.csv（SheetJS 解析 Excel，CSV 自动识别编码）
  $('#importStuBtn').addEventListener('click', function () { $('#importStuFile').click(); });
  $('#importStuFile').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = '';
    if (f) importRosterFile(f);
  });
  $('#stuTemplateBtn').addEventListener('click', function () {
    var csv = '\uFEFF姓名,学号\n张三,1\n李四,2\n王五,3\n';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '学生名单导入模板.csv';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(a.href);
    toast('模板已下载，第一列姓名、第二列学号（可无学号列）');
  });
  // 页面内确认弹窗：替代原生 confirm，触屏友好且不会被浏览器拦截
  function uiConfirm(opts) {
    var mask = $('#dlgMask');
    $('#dlgTitle').textContent = opts.title || '确认操作';
    $('#dlgBody').innerHTML = opts.body || '';
    $('#dlgIcon').textContent = opts.icon || '⚠️';
    $('#dlgOk').textContent = opts.okText || '确认';
    mask.style.display = 'flex';
    return new Promise(function (resolve) {
      function close(val) {
        mask.style.display = 'none';
        $('#dlgOk').onclick = null;
        $('#dlgCancel').onclick = null;
        mask.onclick = null;
        resolve(val);
      }
      $('#dlgOk').onclick = function () { close(true); };
      $('#dlgCancel').onclick = function () { close(false); };
      mask.onclick = function (e) { if (e.target === mask) close(false); };
    });
  }
  // 一键清空名单：页面内弹窗确认，防误触
  $('#clearRoster').addEventListener('click', async function () {
    if (!state.students.length) { toast('名单已经是空的'); return; }
    var ok = await uiConfirm({
      title: '确认清空全部学生名单？',
      body: '当前共 <b style="color:#c0392b">' + state.students.length + '</b> 名学生。<br/>清空后<b>积分记录、分组归属将一并移除，且无法恢复</b>！',
      okText: '确认清空'
    });
    if (!ok) return;
    state.students = [];
    state.groups.forEach(function (g) { g.members = []; });
    selectedStudents.clear(); selectedAtt.clear();
    renderManageLists(); renderStudents(); renderHome(); renderStats(); renderAttendance();
    if (await save()) toast('已清空全部学生名单');
  });
  async function importRosterFile(file) {
    try {
      var rows;
      if (/\.csv$/i.test(file.name)) {
        var buf = new Uint8Array(await file.arrayBuffer());
        var text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch (e) { text = new TextDecoder('gbk').decode(buf); }
        text = text.replace(/^\uFEFF/, '');
        rows = text.split(/\r\n?|\n/).map(function (l) { return l.split(/[,\t;，]/); })
          .filter(function (r) { return r.some(function (c) { return String(c || '').trim(); }); });
      } else {
        if (typeof XLSX === 'undefined') throw new Error('表格组件未加载，请刷新页面重试');
        var wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      }
      var res = parseRosterRows(rows || []);
      if (!res.added) { toast(res.skipped ? '没有新增学生（跳过重复 ' + res.skipped + ' 人）' : '没有读到可导入的学生姓名'); return; }
      renderManageLists(); renderStudents(); renderHome(); renderStats();
      if (await save()) toast('导入完成：新增 ' + res.added + ' 人' + (res.skipped ? '，跳过重复 ' + res.skipped + ' 人' : ''));
    } catch (e) { toast('导入失败：' + e.message); }
  }
  function parseRosterRows(rows) {
    var startIdx = 0;
    if (rows.length && (rows[0] || []).some(function (c) { return /姓名|名字|^name$/i.test(String(c || '').trim()); })) startIdx = 1;
    var existing = {};
    state.students.forEach(function (s) { existing[s.name] = 1; });
    var added = 0, skipped = 0;
    for (var i = startIdx; i < rows.length; i++) {
      var r = rows[i] || [];
      var name = String(r[0] == null ? '' : r[0]).trim().replace(/\s+/g, '');
      if (!name || /^学号$|^序号$|^name$/i.test(name)) continue;
      if (existing[name]) { skipped++; continue; }
      existing[name] = 1;
      var no = String(r[1] == null ? '' : r[1]).trim();
      state.students.push(newStudent(name, no)); added++;
    }
    return { added: added, skipped: skipped };
  }
  $('#stuManageList').addEventListener('click', async function (e) {
    var del = e.target.closest('[data-del-stu]');
    if (del) {
      var s = state.students.filter(function (x) { return x.id === del.dataset.delStu; })[0];
      if (!s || !confirm('确定删除学生「' + s.name + '」吗？其积分记录也会一并移除。')) return;
      state.students = state.students.filter(function (x) { return x.id !== s.id; });
      state.groups.forEach(function (g) { g.members = g.members.filter(function (n) { return n !== s.name; }); });
      renderManageLists(); renderStudents(); renderHome(); renderStats(); if (await save()) toast('已删除学生'); return;
    }
    var ren = e.target.closest('[data-rename-stu]');
    if (ren) {
      var s2 = state.students.filter(function (x) { return x.id === ren.dataset.renameStu; })[0]; if (!s2) return;
      var name = prompt('修改学生姓名', s2.name); if (name === null || !(name = name.trim())) return;
      var old = s2.name; s2.name = name;
      state.groups.forEach(function (g) { g.members = g.members.map(function (n) { return n === old ? name : n; }); });
      (state.events || []).forEach(function (ev) { if (ev.name === old) ev.name = name; });
      (state.models || []).forEach(function (m) { if (m.name === old) m.name = name; });
      (state.fun || []).forEach(function (f) { if (f.unfinished === old) f.unfinished = name; });
      renderManageLists(); renderStudents(); renderHome(); if (await save()) toast('已改名');
    }
  });

  // 小组管理
  $('#addGroup').addEventListener('click', async function () {
    var name = ($('#newGroupName').value || '').trim(); if (!name) { toast('请输入小组名称'); return; }
    state.groups.push({ name: name, points: 0, members: [] });
    $('#newGroupName').value = ''; renderManageLists(); renderHome(); renderStats(); if (await save()) toast('已添加小组');
  });
  $('#groupManageList').addEventListener('click', async function (e) {
    var del = e.target.closest('[data-del-group]');
    if (del) {
      var g = state.groups[+del.dataset.delGroup]; if (!g) return;
      if (!confirm('确定删除小组「' + g.name + '」吗？')) return;
      state.groups.splice(+del.dataset.delGroup, 1);
      renderManageLists(); renderHome(); renderStats(); if (await save()) toast('已删除小组'); return;
    }
    var ren = e.target.closest('[data-rename-group]');
    if (ren) {
      var g2 = state.groups[+ren.dataset.renameGroup]; if (!g2) return;
      var name = prompt('修改小组名称', g2.name); if (name === null || !(name = name.trim())) return;
      g2.name = name; renderManageLists(); renderStats(); if (await save()) toast('已改名');
    }
  });
  $('#groupManageList').addEventListener('change', async function (e) {
    var cb = e.target.closest('[data-gmember]'); if (!cb) return;
    var g = state.groups[+cb.dataset.gmember]; if (!g) return;
    var s = state.students.filter(function (x) { return x.id === cb.dataset.stu; })[0]; if (!s) return;
    // 互斥：同一学生只在一个组
    state.groups.forEach(function (grp) { grp.members = grp.members.filter(function (n) { return n !== s.name; }); });
    if (cb.checked) g.members.push(s.name);
    renderManageLists(); if (await save()) toast('已更新分组');
  });

  // 行为细则
  $('#addRule').addEventListener('click', async function () {
    var dim = $('#ruleDim').value;
    var label = ($('#newRuleLabel').value || '').trim();
    var value = +$('#newRuleValue').value;
    if (!label || !isFinite(value) || value === 0) { toast('请填写细则名称和非零分值'); return; }
    state.behaviors[dim] = state.behaviors[dim] || [];
    state.behaviors[dim].push({ label: label, value: value });
    $('#newRuleLabel').value = ''; $('#newRuleValue').value = '';
    renderDims(); renderManageLists(); if (await save()) toast('已添加细则');
  });
  $('#batchAddRules').addEventListener('click', async function () {
    var text = ($('#batchRules').value || '').trim(); if (!text) { toast('请填写批量细则'); return; }
    var added = 0;
    text.split('\n').forEach(function (l) {
      var p = l.split('|'); var dim = (p[0] || '').trim(), label = (p[1] || '').trim(), value = +p[2];
      if (!dim || !label || !isFinite(value) || !value) return;
      state.dims.indexOf(dim) < 0 && state.dims.push(dim);
      state.behaviors[dim] = state.behaviors[dim] || [];
      state.behaviors[dim].push({ label: label, value: value }); added++;
    });
    $('#batchRules').value = ''; renderDims(); renderManageLists(); if (await save()) toast('已导入 ' + added + ' 条细则');
  });
  $('#ruleList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-del-rule]'); if (!b) return;
    var p = b.dataset.delRule.split('|'), dim = p[0], i = +p[1];
    if (!confirm('确定删除细则「' + (state.behaviors[dim][i] || {}).label + '」吗？')) return;
    state.behaviors[dim].splice(i, 1);
    renderDims(); renderManageLists(); if (await save()) toast('已删除细则');
  });

  // 管理员权限
  $('#createClass').addEventListener('click', async function () {
    var key = ($('#newClassKey').value || '').trim();
    var name = ($('#newClassName').value || '').trim() || key;
    if (!key) { toast('请填写班级代码'); return; }
    try {
      await CloudAPI.createClass(key, name);
      $('#newClassKey').value = ''; $('#newClassName').value = '';
      await initAccess(); await renderAdminPanel(); toast('班级已创建');
    } catch (e) { toast('创建失败：' + e.message); }
  });
  $('#createUser').addEventListener('click', async function () {
    var name = ($('#newUserName').value || '').trim();
    var phone = ($('#newUserPhone').value || '').trim();
    var pwd = $('#newUserPwd').value;
    if (!name) { toast('请填写姓名'); return; }
    if (!/^1\d{10}$/.test(phone)) { toast('请输入正确的 11 位手机号'); return; }
    if (!pwd) { toast('请填写初始密码'); return; }
    try {
      var r = await CloudAPI.createAccount(phone, pwd, name, 'teacher');
      $('#newUserName').value = ''; $('#newUserPhone').value = ''; $('#newUserPwd').value = '';
      $('#createUserResult').textContent = '账号已创建：' + name + ' · ' + phone + ' · 初始密码已设置。请到下方分配班级，并把账号密码线下分发。';
      await initAccess(); await renderAdminPanel(); toast('账号已创建，请分配班级');
    } catch (e) { toast('创建失败：' + e.message); }
  });
  // 课表拖拽导入
  if ($('#scheduleDrop')) {
    var dz = $('#scheduleDrop');
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('dragover'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('dragover'); });
    });
    dz.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) importScheduleFile(f);
    });
  }
  if ($('#scheduleFile')) $('#scheduleFile').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (f) importScheduleFile(f); this.value = '';
  });
  if ($('#scheduleImportApply')) $('#scheduleImportApply').addEventListener('click', async function () {
    if (!scheduleImport) { toast('没有可填入的课表'); return; }
    var filled = 0;
    for (var d = 1; d <= 7; d++) {
      var lines = scheduleImport[d] || [];
      var ta = $('[data-key="schedule' + d + '"]');
      if (ta && lines.length) { ta.value = lines.join('\n'); filled++; }
    }
    serialize();
    $('#scheduleImportPreview').hidden = true;
    if (await save()) toast('课表已导入 ' + filled + ' 天，大屏将自动同步');
  });
  if ($('#scheduleImportCancel')) $('#scheduleImportCancel').addEventListener('click', function () {
    $('#scheduleImportPreview').hidden = true; scheduleImport = null;
  });

  // 文件传输：选择 / 上传 / 下发 / 删除
  var pickedFile = null;
  if ($('#filePick')) $('#filePick').addEventListener('change', function () {
    pickedFile = this.files && this.files[0];
    $('#filePickName').textContent = pickedFile ? (pickedFile.name + ' · ' + (pickedFile.size / 1024).toFixed(1) + ' KB') : '未选择';
  });
  if ($('#fileUpload')) $('#fileUpload').addEventListener('click', async function () {
    var m = $('#fileUploadMsg');
    if (!pickedFile) { m.textContent = '请先选择文件'; return; }
    if (pickedFile.size > 9 * 1024 * 1024) { m.textContent = '文件超过 9 MB 上限'; return; }
    m.textContent = '上传中…';
    try {
      var b64 = await new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
        fr.onerror = function () { reject(new Error('读取文件失败')); };
        fr.readAsDataURL(pickedFile);
      });
      var r = await CloudAPI.uploadFile(pickedFile.name, b64);
      m.textContent = r.ok ? ('上传成功：' + r.name) : ('上传失败：' + (r.error || ''));
      if (r.ok) { pickedFile = null; $('#filePick').value = ''; $('#filePickName').textContent = '未选择'; renderFiles(); }
    } catch (e) { m.textContent = '上传失败：' + e.message; }
  });
  if ($('#fileList')) $('#fileList').addEventListener('click', async function (e) {
    var send = e.target.closest('[data-send-file]');
    if (send) {
      var id = send.dataset.sendFile, name = send.dataset.sendName;
      var sel = $('#fileList').querySelector('[data-send-class="' + id + '"]');
      var key = sel && sel.value;
      if (!key) { toast('请选择班级'); return; }
      var dir = prompt('下发到一体机的目录（留空用默认 C:\\班务大屏文件）：', 'C:\\班务大屏文件');
      if (dir === null) return;
      if (!confirm('确定把「' + name + '」下发到该班级吗？代理在线时会自动下载。')) return;
      try {
        var r = await CloudAPI.sendFile(id, key, dir || 'C:\\班务大屏文件');
        toast(r.ok ? '已下发，可在运维台查看回执' : ('下发失败：' + (r.error || '')));
      } catch (err) { toast('下发失败：' + err.message); }
      return;
    }
    var del = e.target.closest('[data-del-file]');
    if (del) {
      if (!confirm('确定删除该文件吗？已下发到一体机的副本不受影响。')) return;
      try { await CloudAPI.deleteFile(del.dataset.delFile); renderFiles(); toast('已删除'); }
      catch (err) { toast('删除失败：' + err.message); }
    }
  });

  // E8：宫格配置（勾选显示 + 排序）
  if ($('#launcherList')) $('#launcherList').addEventListener('change', function (e) {
    var cb = e.target.closest('[data-launcher-on]'); if (!cb || cb.disabled) return;
    var c = launcherCfg(); var id = cb.dataset.launcherOn;
    c.hidden = c.hidden.filter(function (x) { return x !== id; });
    if (!cb.checked) c.hidden.push(id);
    renderLauncherCfg();
  });
  if ($('#launcherList')) $('#launcherList').addEventListener('click', function (e) {
    var up = e.target.closest('[data-launcher-up]'), down = e.target.closest('[data-launcher-down]');
    var i = up ? +up.dataset.launcherUp : (down ? +down.dataset.launcherDown : -1);
    if (i < 0) return;
    var c = launcherCfg(); var j = up ? i - 1 : i + 1;
    if (j < 0 || j >= c.order.length) return;
    var t = c.order[i]; c.order[i] = c.order[j]; c.order[j] = t;
    renderLauncherCfg();
  });
  if ($('#launcherSave')) $('#launcherSave').addEventListener('click', async function () {
    if (await save()) toast('宫格配置已保存，大屏约 5 秒同步');
  });
  // 工具调用配置
  if ($('#toolAdd')) $('#toolAdd').addEventListener('click', function () {
    var name = ($('#toolName').value || '').trim();
    var icon = ($('#toolIcon').value || '🔧').trim() || '🔧';
    var action = $('#toolAction').value;
    var value = ($('#toolValue').value || '').trim();
    if (!name) { toast('请填写工具名称'); return; }
    if (!value) { toast('请填写工具标识 / 页面 / 网址'); return; }
    if (action === 'url' && !/^https?:\/\//i.test(value)) { toast('外部链接需以 http:// 或 https:// 开头'); return; }
    toolList().push({ name: name, icon: icon, action: action, value: value });
    $('#toolName').value = ''; $('#toolValue').value = '';
    renderToolCfg(); toast('已添加，点「保存工具配置」生效');
  });
  if ($('#toolList')) $('#toolList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tool-del]'); if (!b) return;
    toolList().splice(+b.dataset.toolDel, 1); renderToolCfg();
  });
  if ($('#toolSave')) $('#toolSave').addEventListener('click', async function () {
    if (await save()) toast('工具配置已保存，大屏约 5 秒同步');
  });

  // E7：寄语库
  if ($('#quoteAdd')) $('#quoteAdd').addEventListener('click', async function () {
    var text = ($('#quoteText').value || '').trim();
    if (!text) { toast('请输入寄语'); return; }
    if (text.length > 90) { toast('寄语不能超过 90 字'); return; }
    state.quotes = state.quotes || [];
    state.quotes.push({ text: text, category: $('#quoteCat').value || '自定义' });
    $('#quoteText').value = '';
    renderQuotes(); if (await save()) toast('寄语已添加，大屏将自动同步');
  });
  if ($('#quoteCat')) $('#quoteCat').addEventListener('change', function () { quoteSuggestIdx = 0; renderQuoteSuggest(); });
  if ($('#quoteRandom')) $('#quoteRandom').addEventListener('click', function (e) {
    e.preventDefault(); quoteSuggestIdx++; renderQuoteSuggest();
  });
  if ($('#quoteSuggest')) $('#quoteSuggest').addEventListener('click', function (e) {
    if (e.target.tagName === 'SPAN' && e.target.textContent) $('#quoteText').value = e.target.textContent;
  });
  if ($('#quoteList')) $('#quoteList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-del-quote]'); if (!b) return;
    state.quotes.splice(+b.dataset.delQuote, 1);
    renderQuotes(); if (await save()) toast('寄语已删除');
  });

  // E5：PIN 设置 / 清除
  if ($('#pinSet')) $('#pinSet').addEventListener('click', async function () {
    var pin = ($('#pinInput').value || '').trim();
    if (!/^\d{4,8}$/.test(pin)) { toast('PIN 需 4–8 位数字'); return; }
    if (!confirm('确定设置/修改设置面板 PIN 吗？请务必记住，忘记后只能由管理员清除。')) return;
    try {
      await CloudAPI.settingsPin().set(pin);
      $('#pinInput').value = '';
      markPinUnlocked(); refreshPinStatus(); toast('PIN 已设置');
    } catch (e) { toast('设置失败：' + e.message); }
  });
  if ($('#pinClear')) $('#pinClear').addEventListener('click', async function () {
    var pin = ($('#pinInput').value || '').trim();
    if (!pin) { toast('请输入当前 PIN 以确认清除'); return; }
    if (!confirm('确定清除设置面板 PIN 吗？清除后任何人都能修改班级信息与布局。')) return;
    try {
      await CloudAPI.settingsPin().clear(pin);
      $('#pinInput').value = ''; refreshPinStatus(); toast('PIN 已清除');
    } catch (e) { toast('清除失败：' + e.message); }
  });
  $('#reloadUsers').addEventListener('click', renderAdminPanel);
  $('#userList').addEventListener('change', async function (e) {
    var cb = e.target.closest('[data-assign-user]'); if (!cb) return;
    try {
      if (cb.checked) await CloudAPI.assignTeacher(cb.dataset.assignUser, cb.dataset.assignClass);
      else await CloudAPI.removeAssignment(cb.dataset.assignUser, cb.dataset.assignClass);
      toast(cb.checked ? '已授权该班级' : '已取消该班级授权');
      await renderAdminPanel();
    } catch (err) { cb.checked = !cb.checked; toast('操作失败：' + err.message); }
  });
  $('#userList').addEventListener('click', async function (e) {
    var roleBtn = e.target.closest('[data-set-role]');
    if (roleBtn) {
      var toAdmin = roleBtn.dataset.nextRole === 'admin';
      var toSubject = roleBtn.dataset.nextRole === 'subject_teacher';
      var label = (roleBtn.textContent || '').trim();
      var tip = '确定把该用户' + label + '吗？' +
        (toAdmin ? '\n\n管理员可管理所有班级。' :
         toSubject ? '\n\n科任老师仅能编辑所教学科的作业与消消乐，需在上方填写任教学科。' :
         '\n\n设为班主任后，还需勾选下方班级才会出现对应大屏。');
      if (!confirm(tip)) return;
      try {
        await CloudAPI.setUserRole(roleBtn.dataset.setRole, roleBtn.dataset.nextRole);
        await initAccess(); await renderAdminPanel(); toast('已' + label);
      } catch (err) { toast('操作失败：' + err.message); }
      return;
    }
    // E6：保存科任老师任教学科
    var subBtn = e.target.closest('[data-save-subjects]');
    if (subBtn) {
      var input = $('#userList').querySelector('[data-subjects="' + subBtn.dataset.saveSubjects + '"]');
      var subjects = ((input && input.value) || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
      try {
        var uid = subBtn.dataset.saveSubjects;
        var userRow = (window.__adminUsers || []).filter(function (u) { return u.user_id === uid; })[0];
        var keys = userRow && userRow.classes && userRow.classes.length ? userRow.classes : [];
        if (!keys.length) { toast('请先勾选该科任老师的班级'); return; }
        for (var i = 0; i < keys.length; i++) await CloudAPI.assignSubjects(uid, keys[i], subjects);
        toast('任教学科已保存：' + subjects.join('、'));
        await renderAdminPanel();
      } catch (err) { toast('保存失败：' + err.message); }
      return;
    }
    // E2：管理员重置密码
    var rstBtn = e.target.closest('[data-reset-pwd]');
    if (rstBtn) {
      var name = rstBtn.dataset.resetName || '该用户';
      if (!confirm('确定重置「' + name + '」的密码吗？\n\n重置后该账号所有登录立即失效，必须由管理员线下告知新密码后才能重新登录。')) return;
      var np = prompt('输入新密码（需满足强度：8 位以上，含字母、数字与符号）：');
      if (!np) return;
      try {
        await CloudAPI.resetUserPassword(rstBtn.dataset.resetPwd, np);
        toast('密码已重置，请线下分发新密码');
      } catch (err) { toast('重置失败：' + err.message); }
      return;
    }
    var delBtn = e.target.closest('[data-delete-user]');
    if (delBtn) {
      var id = delBtn.dataset.deleteUser, name = delBtn.dataset.deleteName || '该班主任';
      if (!confirm('确定删除班主任「' + name + '」吗？\n\n将清除其班主任角色、班级授权和注册信息，该账号将无法再登录管理端。此操作不可撤销（可从下方列表恢复）。')) return;
      try { await CloudAPI.deleteTeacher(id, name, delBtn.dataset.deletePhone || ''); await renderAdminPanel(); toast('已删除班主任并清除注册信息'); }
      catch (err) { toast('删除失败：' + err.message); }
    }
  });
  $('#blockedList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-restore]'); if (!b) return;
    if (!confirm('恢复后，该用户可以重新用手机号验证码注册。确定恢复吗？')) return;
    try { await CloudAPI.restoreTeacher(b.dataset.restore); await renderAdminPanel(); toast('已恢复，可让其重新注册'); }
    catch (err) { toast('恢复失败：' + err.message); }
  });

  async function afterLogin() {
    $('#authView').hidden = true; $('#appView').hidden = false;
    fillForm();
    try {
      await initAccess();
      if (!$('#noAccess').hidden || !$('#blockedView').hidden) return;
      await load();
      goto('home');
      showIosHome();
    } catch (e) { sync('权限读取失败：' + e.message); toast('权限读取失败：' + e.message); }
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    if (!cloudReady) { msg('云服务未就绪，请检查网络'); return; }
    var r = await CloudAPI.restoreAuth();
    if (r.callbackError) { msg(r.callbackError); return; }
    if (!r.session) return;
    session = r.session; await afterLogin();
  }
  boot();
})();

/* ============================================================
   添加到桌面（PWA 安装 + 各平台引导 + .url 兜底）
   独立 IIFE，捕获 beforeinstallprompt 越早越好
   ============================================================ */
(function () {
  'use strict';
  var deferredPrompt = null;
  var btns = document.querySelectorAll('[data-install]');
  var mask = document.getElementById('installMask');
  var stepsBox = document.getElementById('installSteps');
  var primary = document.getElementById('installPrimary');
  var intro = document.getElementById('installIntro');
  if (!btns.length || !mask) return;
  function setBtnsHidden(v) { for (var i = 0; i < btns.length; i++) btns[i].hidden = v; }

  var UA = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(UA) ||
              (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/i.test(UA);
  var isMobile = isIOS || isAndroid || /Mobile/i.test(UA);

  // 已安装为应用时隐藏按钮
  if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
    setBtnsHidden(true);
  }
  window.addEventListener('appinstalled', function () {
    setBtnsHidden(true);
    closeMask();
    try { toast && toast('已添加到桌面'); } catch (e) {}
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    setBtnsHidden(false);
  });

  function closeMask() { mask.hidden = true; }
  document.getElementById('installClose').addEventListener('click', closeMask);
  mask.addEventListener('click', function (e) { if (e.target === mask) closeMask(); });

  function step(n, html) {
    return '<div class="insetp"><b>' + n + '</b><span>' + html + '</span></div>';
  }

  // 下载 Windows .url 快捷方式（浏览器无法直接写桌面，只能下载后拖过去）
  function downloadUrlShortcut() {
    var url = location.href.split('#')[0].replace(/([?&])local=1&?/, '$1').replace(/[?&]$/, '');
    var name = (document.getElementById('heroClass') &&
                document.getElementById('heroClass').textContent || '').trim() || '班级管理';
    name = name.replace(/[\\/:*?"<>|]/g, '');
    var content = '[InternetShortcut]\r\nURL=' + url + '\r\nIconIndex=0\r\n';
    try {
      var blob = new Blob(['\ufeff' + content], { type: 'application/octet-stream' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name + '-班务管理.url';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return true;
    } catch (e) { return false; }
  }

  function showDialog(mode) {
    stepsBox.innerHTML = '';
    var wantMobile = (mode === 'mobile') || (mode !== 'pc' && isMobile);

    if (wantMobile) {
      // 手机端：按系统给出「添加到主屏幕」步骤
      if (isIOS) {
        intro.textContent = '苹果手机加到主屏幕（所有网页都这样，3 步）：';
        stepsBox.innerHTML =
          step(1, '点浏览器底部中间的 <kbd>分享</kbd> 按钮（方框向上箭头）') +
          step(2, '在列表里找到并点 <kbd>添加到主屏幕</kbd>') +
          step(3, '点右上角 <kbd>添加</kbd>，主屏幕出现「班级管理」图标');
      } else {
        intro.textContent = '安卓手机加到主屏幕（按下面步骤操作）：';
        if (deferredPrompt) {
          stepsBox.innerHTML =
            step(1, '点下面 <kbd>安装到桌面</kbd>，在弹窗里点 <kbd>安装</kbd>') +
            step(2, '主屏幕出现「班级管理」图标，点开即用');
        } else {
          stepsBox.innerHTML =
            step(1, '点浏览器右上角 <kbd>⋮</kbd> 菜单') +
            step(2, '选 <kbd>添加到主屏幕</kbd> 或 <kbd>安装应用</kbd>') +
            step(3, '确认后主屏幕出现「班级管理」图标');
        }
      }
      if (deferredPrompt && !isIOS) {
        primary.textContent = '安装到桌面';
        primary.onclick = function () {
          closeMask();
          deferredPrompt.prompt();
          deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
        };
      } else {
        primary.textContent = '知道了';
        primary.onclick = closeMask;
      }
    } else {
      // 电脑端：PWA 一键安装 + .url 快捷方式兜底
      if (deferredPrompt) {
        intro.textContent = '点下面「安装到桌面」，浏览器弹出确认后点「安装」即可。';
        stepsBox.innerHTML =
          step(1, '点 <kbd>安装到桌面</kbd> → 弹窗里点 <kbd>安装</kbd>') +
          step(2, '桌面出现「班级管理」图标，点开就是本班管理端');
        primary.textContent = '安装到桌面';
        primary.onclick = function () {
          closeMask();
          deferredPrompt.prompt();
          deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
        };
      } else {
        intro.textContent = '浏览器装不了应用时，下载快捷方式文件放到桌面即可。';
        stepsBox.innerHTML =
          step(1, '推荐用 <kbd>Edge</kbd> 或 <kbd>Chrome</kbd> 打开本页，点地址栏右侧 <kbd>安装应用</kbd> 图标') +
          step(2, '或点下面按钮下载 <kbd>.url</kbd> 文件') +
          step(3, '把下载的文件拖到电脑桌面，双击即可打开本班管理端');
        primary.textContent = '下载电脑快捷方式';
        primary.onclick = function () {
          if (downloadUrlShortcut()) { closeMask(); try { toast && toast('已下载，拖到电脑桌面即可'); } catch (e) {} }
        };
      }
    }
    mask.hidden = false;
  }

  for (var i = 0; i < btns.length; i++) {
    (function (b) {
      b.addEventListener('click', function () { showDialog(b.getAttribute('data-install')); });
    })(btns[i]);
  }
})();
