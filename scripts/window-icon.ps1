# Keeps Idea Tryouts's app windows sharp and on their own taskbar button (Windows). Started hidden by
# the server (server/src/main.ts) when it serves the dashboard; one copy runs for each server, and it
# ends when the server process ends. One for all of them left the window of a second server with Edge's
# blurred icon and a taskbar button of its own (2026-12-23). See scripts/windows/AgentCityShell.cs for why it is needed.
param([int]$Port = 8787, [int]$ServerPid = 0)

$mutex = New-Object System.Threading.Mutex($false, "Local\AgentCityWindowIcon$Port")
if (-not $mutex.WaitOne(0)) { exit 0 }

$root = Split-Path -Parent $PSScriptRoot
Add-Type -Path (Join-Path $PSScriptRoot 'windows\AgentCityShell.cs')
$source = Join-Path $root 'client\public\agent-city.ico'
# Windows caches an app's icon by its file's path, so a new logo under the same name would keep
# showing the old one. The taskbar is given a copy named after its content instead.
$hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.Substring(0, 12).ToLowerInvariant()
$icons = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AgentCity\icons'
New-Item -ItemType Directory -Force -Path $icons | Out-Null
$ico = Join-Path $icons "agent-city-$hash.ico"
if (-not (Test-Path -LiteralPath $ico)) { Copy-Item -LiteralPath $source -Destination $ico }
# What a pin made from the window runs: the download's own program, or in a copy of the source Idea Tryouts.cmd with no
# console window (see shortcut.ps1).
$cmd = Join-Path $root 'Idea Tryouts.cmd'
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$hidden = '--headless "' + $cmd + '" --hidden'
$program = Join-Path $root 'Idea Tryouts.exe'
if (Test-Path -LiteralPath $program) { $runs = $program; $with = ''; $relaunch = '"' + $program + '"' }
else { $runs = $conhost; $with = $hidden; $relaunch = '"' + $conhost + '" ' + $hidden }
# The app was called Agent City until 2026-12-27: a pin of that time runs a file that only passes on to this one.
$cmdBefore = Join-Path $root 'Agent City.cmd'
$hiddenBefore = '--headless "' + $cmdBefore + '" --hidden'
# A pin or shortcut made before 2026-12-23 runs Idea Tryouts.cmd by itself, which flashes a terminal: it is
# pointed at the same file with no window, and at the logo of today: Windows keeps old pins and uses one again
# for a new pin of the same window, and it showed the logo of three weeks ago (the owner, 2026-12-23). One made
# before 1.0.3 runs a .cmd that the download no longer has, and is pointed at its program (644). Only ones that run
# this very copy are touched.
$shell = New-Object -ComObject WScript.Shell
$pins = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned'
$links = @()
foreach ($name in 'Idea Tryouts', 'Agent City') {
  $links += @(Get-ChildItem -LiteralPath $pins -Recurse -Filter "$name*.lnk" -ErrorAction SilentlyContinue | ForEach-Object FullName)
  # One made by hand has a name of its own ("Idea Tryouts.cmd - Shortcut"): left out, it led nowhere after the update to 1.0.3.
  foreach ($dir in 'Programs', 'Desktop') {
    $links += @(Get-ChildItem -LiteralPath ([Environment]::GetFolderPath($dir)) -Filter "$name*.lnk" -ErrorAction SilentlyContinue | ForEach-Object FullName)
  }
}
$changed = $false
foreach ($link in $links) {
  if (-not (Test-Path -LiteralPath $link)) { continue }
  try {
    $s = $shell.CreateShortcut($link)
    if ($s.TargetPath -notin $cmd, $cmdBefore, $program -and $s.Arguments -notin $hidden, $hiddenBefore) { continue }
    if ($s.TargetPath -eq $runs -and $s.Arguments -eq $with -and $s.IconLocation -eq "$ico,0") { continue }
    $s.TargetPath = $runs
    $s.Arguments = $with
    $s.IconLocation = "$ico,0"
    $s.Save()
    $changed = $true
  } catch { }
}
# Pins and shortcuts carry the id the browser gives the window, so it opens inside them. (A pin made from
# the window itself is Windows' own and keeps the id it was made with: unpin and pin again to move it.)
function Set-LinkIds([string]$id) {
  foreach ($link in $links) {
    if (Test-Path -LiteralPath $link) { try { [void][AgentCityShell]::SetShortcutAppId($link, $id) } catch { } }
  }
}
if ($changed) { [AgentCityShell]::PicturesChanged() }
$given = $null
# Right after the server starts, look 10 times a second: until then the window has Edge's blurred icon.
$fastUntil = (Get-Date).AddSeconds(15)
while ($true) {
  [void][AgentCityShell]::Keep("127.0.0.1:$Port", $ico, $relaunch)
  $id = [AgentCityShell]::WindowId
  if ($id -and $id -ne $given) { $given = $id; Set-LinkIds $id }
  if ($ServerPid -and -not (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) { break }
  if ((Get-Date) -lt $fastUntil) { Start-Sleep -Milliseconds 100 } else { Start-Sleep -Milliseconds 500 }
}
$mutex.ReleaseMutex()
