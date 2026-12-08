# 在桌面和开始菜单创建「Video Studio」快捷方式（双击即打开编辑器窗口）。
# 用法：powershell -ExecutionPolicy Bypass -File studio\make-shortcut.ps1
# 已有同名快捷方式会被更新（包括图标）。
$here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$root = Split-Path -Parent $here
$node = (Get-Command node -ErrorAction Stop).Source
$src = Join-Path $root "studio\assets\icon.ico"
# Windows 按路径缓存快捷方式图标：把图标复制成带内容指纹的文件名，图标一变路径就变，缓存自然失效
$hash = (Get-FileHash $src -Algorithm SHA256).Hash.Substring(0, 8).ToLower()
$iconDir = Join-Path $root ".cache\icons"
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
$icon = Join-Path $iconDir "video-studio-$hash.ico"
if (-not (Test-Path $icon)) { Copy-Item $src $icon }
$shell = New-Object -ComObject WScript.Shell
$targets = @(
  [Environment]::GetFolderPath("Desktop"),
  [Environment]::GetFolderPath("Programs")
)
foreach ($dir in $targets) {
  $path = Join-Path $dir "Video Studio.lnk"
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $node
  $lnk.Arguments = "`"$(Join-Path $root 'studio\launch.mjs')`""
  $lnk.WorkingDirectory = $root
  $lnk.WindowStyle = 7   # 最小化启动，不弹黑框
  $lnk.Description = "Video Studio：Remotion 代码视频编辑器"
  $lnk.IconLocation = "$icon,0"
  $lnk.Save()
  Write-Output "已创建：$path"
}
# 通知资源管理器刷新图标
try { & ie4uinit.exe -show } catch {}
