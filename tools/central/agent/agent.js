/* 班务大屏集中版 · 极简本机代理（各班一体机运行）
 * 职责：向中心 server 注册/心跳/轮询命令，执行白名单命令后回传结果。
 * 零依赖 Node；命令实际执行用 PowerShell（TTS/锁屏/关机重启）与 HTTP 通知（刷新UI）。
 * 关机/重启为高危受控命令：中心默认关闭，需总管理员下发，本机固定 5 分钟倒计时可取消。
 * 用法：
 *   set CENTER_URL=http://10.224.98.121:8080
 *   set AGENT_TOKEN=<与中心一致>
 *   set AGENT_KEY=class1
 *   node agent.js
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const CENTER = process.env.CENTER_URL || 'http://127.0.0.1:8080';
const TOKEN = process.env.AGENT_TOKEN || '';
const KEY = process.env.AGENT_KEY || 'class1';
const VERSION = '8.0.5-M8I';
const HEARTBEAT_MS = 30000;
const POLL_MS = 2000;

function api(path, method, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, CENTER);
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { 'Authorization': 'Bearer ' + TOKEN };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: method || 'GET', headers }, res => {
      let buf = ''; res.on('data', c => buf += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: res.statusCode, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

// 从中心下载文件二进制（代理令牌鉴权），零依赖 http
function downloadFile(fileId, fileName, targetDir) {
  return new Promise((resolve) => {
    const u = new URL('/api/files/download?id=' + encodeURIComponent(fileId), CENTER);
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: 'GET', headers: { 'Authorization': 'Bearer ' + TOKEN } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve({ ok: false, error: '下载失败 HTTP ' + res.statusCode });
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          const dir = path.resolve(targetDir || 'C:\\班务大屏文件');
          fs.mkdirSync(dir, { recursive: true });
          // 文件名清洗：去路径分隔符，防目录穿越
          const safe = String(fileName || 'file.bin').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
          const dest = path.join(dir, safe);
          fs.writeFileSync(dest, Buffer.concat(chunks));
          resolve({ ok: true, output: 'saved:' + dest, size: Buffer.concat(chunks).length });
        } catch (e) { resolve({ ok: false, error: '写入失败：' + e.message }); }
      });
    });
    r.on('error', e => resolve({ ok: false, error: '网络错误：' + e.message }));
    r.end();
  });
}

function runPs(script) {
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true }, (err, stdout) => resolve({ ok: !err, output: String(stdout || '').slice(0, 300) }));
  });
}
// 高危命令专用：普通 runPs 只看 PowerShell 是否启动，shutdown.exe 失败会误报成功。
// 这里显式读 $LASTEXITCODE，只有 0 才回传 ok=true。
function runPower(script) {
  return new Promise(resolve => {
    const wrapped = script + '; $code=$LASTEXITCODE; if ($code -eq 0) { \'scheduled\' } else { \'FAILED:\' + $code }';
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrapped],
      { windowsHide: true }, (err, stdout, stderr) => {
        const out = String(stdout || '') + String(stderr || '');
        resolve({ ok: !err && /scheduled/.test(out), output: out.slice(0, 300) });
      });
  });
}
function psQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
function cleanReason(s) {
  return String(s || '集中运维').replace(/[\r\n"'<>&|;`$]/g, ' ').replace(/\s+/g, ' ').slice(0, 80);
}

// 命令白名单实现：与服务端 agent.js COMMANDS 一致
async function execute(cmd, params) {
  switch (cmd) {
    case 'reloadUI':
      // 浏览器端事件驱动同步会自行刷新；代理记录即可
      return { ok: true, note: 'UI 由 rev 探测自动刷新' };
    case 'shout': {
      const text = String((params && params.text) || '').replace(/['"]/g, ' ').slice(0, 200);
      if (!text) return { ok: false, error: '喊话内容为空' };
      return runPs("Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Speak('" + text + "')");
    }
    case 'snapshot': {
      const file = 'C:\\班务大屏快照\\' + KEY + '-' + Date.now() + '.png';
      return runPs("New-Item -ItemType Directory -Force -Path 'C:\\班务大屏快照' | Out-Null; " +
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; " +
        "$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; " +
        "$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); " +
        "$g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); " +
        "$bmp.Save('" + file + "'); $g.Dispose(); $bmp.Dispose(); 'saved:" + file + "'");
    }
    case 'lockScreen':
      return runPs('rundll32.exe user32.dll,LockWorkStation');
    case 'alarm': {
      const min = Math.max(1, Math.min(120, Number((params && params.minutes) || 5)));
      return runPs('timeout /t ' + (min * 60) + ' /nobreak >nul');
    }
    // M8-E 高危命令：固定 5 分钟倒计时，期间可在运维台点「取消关机」。
    // 倒计时秒数只认本地常量，忽略 params.countdownSec，防止调用方缩短取消窗口。
    case 'shutdown':
    case 'restart': {
      const reason = cleanReason(params && params.reason);
      const flag = cmd === 'restart' ? '/r' : '/s';
      return runPower('shutdown.exe ' + flag + ' /t 300 /c ' + psQuote('集中运维：' + reason));
    }
    case 'cancelShutdown':
      return runPower('shutdown.exe /a');
    // 文件传输：从中心下载文件到班级一体机指定目录（普通命令，无需高危双确认）
    case 'transferFile': {
      const fileId = String((params && params.fileId) || '');
      const fileName = String((params && params.fileName) || 'file.bin');
      const targetDir = String((params && params.targetDir) || 'C:\\班务大屏文件');
      if (!fileId) return { ok: false, error: '缺少文件 ID' };
      return downloadFile(fileId, fileName, targetDir);
    }
    default:
      return { ok: false, error: '代理不支持的命令：' + cmd };
  }
}

(async () => {
  console.log('[agent] 集中版代理启动 key=' + KEY + ' center=' + CENTER);
  let r = await api('/api/agent/register', 'POST', { key: KEY, version: VERSION }).catch(e => ({ status: 0, error: e.message }));
  if (!r.json || !r.json.ok) {
    console.error('[agent] 注册失败：' + (r.error || JSON.stringify(r.json)));
    process.exit(1);
  }
  console.log('[agent] 注册成功');
  setInterval(() => { api('/api/agent/heartbeat', 'POST', { key: KEY }).catch(() => {}); }, HEARTBEAT_MS);
  setInterval(async () => {
    try {
      const p = await api('/api/agent/poll?key=' + encodeURIComponent(KEY), 'GET');
      if (!p.json || !p.json.commands) return;
      for (const c of p.json.commands) {
        console.log('[agent] 执行命令 ' + c.cmd + ' (' + c.id + ')');
        const result = await execute(c.cmd, c.params);
        await api('/api/agent/result', 'POST', { id: c.id, result }).catch(() => {});
        console.log('[agent] 结果 ' + (result.ok ? 'OK' : 'FAIL'));
      }
    } catch (e) { console.error('[agent] 轮询失败：' + e.message); }
  }, POLL_MS);
})();
