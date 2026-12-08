# 在桌面和开始菜单创建「Video Studio」快捷方式（双击即打开编辑器窗口）。
# 用法：powershell -ExecutionPolicy Bypass -File studio\make-shortcut.ps1
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$icon = Join-Path $root "studio\assets\icon.ico"
$shell = New-Object -ComObject WScript.Shell
$targets = @(
  [Environment]::GetFolderPath("Desktop"),
  (Join-Path ([Environment]::GetFolderPath("Programs")) "")
)
foreach ($dir in $targets) {
  $lnk = $shell.CreateShortcut((Join-Path $dir "Video Studio.lnk"))
  $lnk.TargetPath = $node
  $lnk.Arguments = "`"$(Join-Path $root 'studio\launch.mjs')`""
  $lnk.WorkingDirectory = $root
  $lnk.WindowStyle = 7   # 最小化启动，不弹黑框
  $lnk.Description = "Video Studio：Remotion 代码视频编辑器"
  if (Test-Path $icon) { $lnk.IconLocation = $icon }
  $lnk.Save()
  Write-Output "已创建：$(Join-Path $dir 'Video Studio.lnk')"
}
