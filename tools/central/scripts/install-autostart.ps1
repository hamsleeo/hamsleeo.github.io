# 班务大屏集中版 · 计划任务自启安装（SYSTEM 账户，免登录自启）
# 替代第一版「VBS 放启动文件夹」：重启停在登录界面时服务照样运行。
# 用法（管理员 PowerShell）：powershell -ExecutionPolicy Bypass -File install-autostart.ps1 -DeployDir "D:\班务大屏集中版"
param(
  [Parameter(Mandatory=$true)][string]$DeployDir,
  [string]$TaskPrefix = 'BanWuCentral',
  [string]$AgentToken = '',
  [string]$RootAdminPhone = '',
  [switch]$EnableHighRisk,      # 兼容旧用法：默认已启用，保留此参数只为不破坏旧命令
  [switch]$DisableHighRisk,     # 仅此开关显式关闭高危命令
  [switch]$SkipEnv,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'

$serverDir = Join-Path $DeployDir 'site\teacher-toolbox\tools\class-screen\local-server'
$nodeExe   = Join-Path $DeployDir 'node\node.exe'
$cfExe     = Join-Path $DeployDir 'cloudflared.exe'
$guardPs1  = Join-Path $DeployDir 'scripts\隧道守护.ps1'
$Q = [char]34

function Remove-Task([string]$name) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "  [卸载] 已删除计划任务 $name"
  }
}
function New-Task([string]$name, [string]$exe, [string]$args, [string]$workDir) {
  $action = New-ScheduledTaskAction -Execute $exe -Argument $args -WorkingDirectory $workDir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null
  Write-Host "  [安装] $name  (SYSTEM / 开机触发 / 失败重启3次)"
}

if ($Uninstall) {
  Remove-Task ($TaskPrefix + '-Server')
  Remove-Task ($TaskPrefix + '-TunnelGuard')
  Write-Host '卸载完成。'
  exit 0
}

if (-not (Test-Path $nodeExe)) { Write-Host "  [错误] 找不到 $nodeExe"; exit 1 }
if (-not (Test-Path $serverDir)) { Write-Host "  [错误] 找不到 $serverDir"; exit 1 }

# SYSTEM 计划任务继承「系统环境变量」，因此部署参数写 Machine 级，而不是用户级。
if (-not $SkipEnv) {
  [Environment]::SetEnvironmentVariable('CENTRAL_OPS','1','Machine')
  [Environment]::SetEnvironmentVariable('PORT','8080','Machine')
  [Environment]::SetEnvironmentVariable('BACKUP_INTERVAL_H','6','Machine')
  if ($AgentToken) { [Environment]::SetEnvironmentVariable('AGENT_TOKEN',$AgentToken,'Machine') }
  if ($RootAdminPhone) { [Environment]::SetEnvironmentVariable('CENTRAL_ROOT_ADMIN',$RootAdminPhone,'Machine') }
  # D1：部署时默认启用高危命令；仅显式 -DisableHighRisk 才关闭
  $hr = if ($DisableHighRisk) { '0' } else { '1' }
  [Environment]::SetEnvironmentVariable('CENTRAL_HIGH_RISK',$hr,'Machine')
  Write-Host "  [环境] CENTRAL_OPS=1 / PORT=8080 / CENTRAL_HIGH_RISK=$hr / 总管理员=$RootAdminPhone"
}

Write-Host '==============================================================='
Write-Host '班务大屏集中版 · 计划任务自启安装（SYSTEM 免登录）'
Write-Host '==============================================================='
Write-Host "  部署目录: $DeployDir"

# 1) 数据服务：node server.js（输出写日志）
New-Task ($TaskPrefix + '-Server') $nodeExe 'server.js' $serverDir

# 2) 隧道守护：每 2 分钟检查 8 条隧道，掉线自动修复（HTTP2/IPv4）
if (Test-Path $guardPs1) {
  $guardArgs = '-NoProfile -ExecutionPolicy Bypass -File ' + $Q + $guardPs1 + $Q
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $guardArgs -WorkingDirectory $DeployDir
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 2)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName ($TaskPrefix + '-TunnelGuard') -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null
  Write-Host "  [安装] $TaskPrefix-TunnelGuard  (SYSTEM / 每2分钟 / HTTP2+IPv4自愈)"
} else {
  Write-Host "  [跳过] 未找到隧道守护脚本：$guardPs1"
}

# 3) 重启服务使新环境变量生效（安装后立即生效，无需重启电脑）
Stop-ScheduledTask -TaskName ($TaskPrefix + '-Server') -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName ($TaskPrefix + '-Server') -ErrorAction SilentlyContinue

Write-Host ''
Write-Host '安装完成。验证：'
Write-Host '  Get-ScheduledTask | ? TaskName -like "BanWuCentral*"'
Write-Host '  curl http://127.0.0.1:8080/api/health'
Write-Host '注意：SYSTEM 账户下云盘/映射盘可能不可见，部署目录请放本地磁盘。'
Write-Host '高危命令：默认启用（D1）；管理员可管全部班级，班主任凭班级分配仅可管本班（-RootAdminPhone 仅作审计标记，可选）。'
Write-Host '如需关闭高危命令，安装时加 -DisableHighRisk。账号不开放自助注册，统一由管理员后台新建并分发。'
