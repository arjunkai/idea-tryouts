# Put an Idea Tryouts shortcut, with its icon, in the Start menu (and on the desktop with -Desktop),
# or take it away with -Remove. It runs the download's Idea Tryouts.exe, or in a copy of the source Idea Tryouts.cmd with no
# console window at all.
#
#   npm run app:shortcut
#   npm run app:shortcut -- -Desktop
#   npm run app:shortcut -- -Remove
#
# Only this user's Start menu and desktop are touched; nothing needs administrator rights.
# -Folder writes the shortcut somewhere else instead (the tests use it).
param([switch]$Desktop, [switch]$Remove, [string]$Folder)

$root = Split-Path -Parent $PSScriptRoot
$folders = @()
if ($Folder) { $folders += $Folder } else {
  $folders += [Environment]::GetFolderPath('Programs')
  if ($Desktop) { $folders += [Environment]::GetFolderPath('Desktop') }
}

$shell = New-Object -ComObject WScript.Shell
foreach ($dir in $folders) {
  $link = Join-Path $dir 'Idea Tryouts.lnk'
  # Until 2026-12-27 the app was called Agent City. Only a shortcut to this very folder is taken away.
  $before = Join-Path $dir 'Agent City.lnk'
  if ((Test-Path -LiteralPath $before) -and $shell.CreateShortcut($before).WorkingDirectory -eq $root) { Remove-Item -LiteralPath $before }
  if ($Remove) {
    if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link; "Removed $link" }
    continue
  }
  $shortcut = $shell.CreateShortcut($link)
  $program = Join-Path $root 'Idea Tryouts.exe'
  if (Test-Path -LiteralPath $program) {
    $shortcut.TargetPath = $program
    $shortcut.Arguments = ''
  } else {
    # Windows' own console host, asked to show nothing: a .cmd started by itself flashes a terminal.
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
    $shortcut.Arguments = '--headless "' + (Join-Path $root 'Idea Tryouts.cmd') + '" --hidden'
  }
  $shortcut.WorkingDirectory = $root
  $shortcut.WindowStyle = 7
  $shortcut.IconLocation = (Join-Path $root 'client\public\agent-city.ico') + ',0'
  $shortcut.Description = 'Start Idea Tryouts and open its window'
  $shortcut.Save()
  # Its taskbar identity is given by window-icon.ps1 at the next start, once the browser has named the window.
  "Made $link"
}
