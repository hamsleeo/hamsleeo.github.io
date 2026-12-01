# 班务大屏集中版 · 隧道守护（每 2 分钟调用，HTTP2/IPv4 强制 + 掉线自愈）
# 来源：第一版「隧道守护.ps1」升级；增加本地服务自愈、按 Host 分班校验、详细日志。
$ErrorActionPreference = 'Stop'
$deploy = Split-Path -Parent $MyInvocation.MyCommand.Path
$repair = Join-Path $deploy '修复外网隧道.ps1'
$lock = Join-Path $deploy 'tunnel-guardian.lock'
$log = Join-Path $deploy 'tunnel-guardian.log'

function Log([string]$msg) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $msg
  Add-Content -LiteralPath $log -Value $line -Encoding UTF8
}

# 5 分钟内修过就跳过，避免重复重启隧道造成 Cloudflare 限流
if (Test-Path $lock) {
  $age = (Get-Date) - (Get-Item $lock).LastWriteTime
  if ($age.TotalMinutes -lt 5) { exit 0 }
}

# 1) 本地服务健康检查，挂了先拉起
$localCode = '000'
try { $localCode = & curl.exe -s -m 5 -o NUL -w '%{http_code}' 'http://127.0.0.1:8080/api/health' 2>$null } catch {}
if ([string]$localCode -ne '200') {
  Log "本地服务异常($localCode)，尝试启动 SERVER 计划任务"
  Start-ScheduledTask -TaskName 'BanWuCentral-Server' -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
  try { $localCode = & curl.exe -s -m 5 -o NUL -w '%{http_code}' 'http://127.0.0.1:8080/api/health' 2>$null } catch {}
  Log "本地服务重启后 = $localCode"
}

# 2) 8 条外网隧道健康检查
$bad = @()
for ($i = 1; $i -le 8; $i++) {
  $code = '000'
  try { $code = & curl.exe -s -m 6 -o NUL -w '%{http_code}' "https://c$i.smartlearner.top/api/health" 2>$null } catch {}
  if ([string]$code -ne '200') { $bad += "c$i" }
}
if ($bad.Count -eq 0) { Log '8 条隧道全部 200'; exit 0 }

# 3) 触发修复
Log ("检测到异常隧道: " + ($bad -join ','))
'' | Set-Content -Path $lock -Encoding ascii
if (Test-Path $repair) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $repair
  Log '已触发隧道修复脚本'
} else {
  Log "  [错误] 找不到 $repair"
}
exit 0
