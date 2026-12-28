# Bring the open Idea Tryouts window to the front: a second start of the app shows the window that
# is there instead of opening another. Prints True when it found one, False otherwise.
#
# The window is Edge or Chrome in app mode with its own profile (scripts/start.mjs), so that
# browser process holds only Idea Tryouts windows, and an app window's title is the page's title
# alone: the app's name, or a page's name before it ("Town: Idea Tryouts"). An ordinary browser
# window adds " - Microsoft Edge" or " - Google Chrome", so it never ends with the app's name.
# Matching the name alone missed every window once pages had titles of their own, and a second
# start opened a second window.
param([string]$Title = 'Idea Tryouts')

$signatures = @'
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
'@
Add-Type -Namespace AgentCity -Name Win -MemberDefinition $signatures

$window = Get-Process -Name msedge, chrome -ErrorAction SilentlyContinue |
  Where-Object {
    $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -eq $Title -or $_.MainWindowTitle -like "*: $Title")
  } |
  Select-Object -First 1
if (-not $window) { 'False'; exit 0 }
$handle = $window.MainWindowHandle
if ([AgentCity.Win]::IsIconic($handle)) { [void][AgentCity.Win]::ShowWindowAsync($handle, 9) }  # SW_RESTORE
[void][AgentCity.Win]::SetForegroundWindow($handle)
'True'
