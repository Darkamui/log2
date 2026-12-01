param(
    [switch]$Launch,
    [switch]$Close,
    [switch]$Show,
    [string]$Rom = 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba',
    [string]$EvidenceDirectory = 'reviews/1A/alfe-20261130',
    [string]$Emulator = '.build/gate1a-alfe/mgba/mGBA.exe',
    [ValidateSet('None','Return','Down','Up','Left','Right','X')][string]$Key = 'None',
    [string]$Capture = 'boot',
    [int]$WaitSeconds = 2
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$evidence = [IO.Path]::GetFullPath((Join-Path $root $EvidenceDirectory))
$state = Join-Path $evidence 'mgba-process.json'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Gate1AWindow {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public delegate bool EnumProc(IntPtr h, IntPtr param);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr param);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
    public static IntPtr Find(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, p) => { uint owner; GetWindowThreadProcessId(h, out owner);
            var title = new System.Text.StringBuilder(512); GetWindowText(h, title, 512);
            if (owner == pid && title.ToString().Contains("mGBA")) { found = h; return false; }
            return true; }, IntPtr.Zero);
        return found;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
'@
[Gate1AWindow]::SetProcessDPIAware() | Out-Null
if ($Launch) {
    if (Test-Path $state) { throw 'Existing launch record: inspect and close that process first.' }
    $romPath = [IO.Path]::GetFullPath((Join-Path $root $Rom))
    $exe = [IO.Path]::GetFullPath((Join-Path $root $Emulator))
    $opts = @('-C', 'videoDriver=0', '-C', 'pauseOnFocusLost=0', '-C', 'mute=1',
        '-C', ('"savegamePath=' + $evidence + '"'),
        '-C', ('"savestatePath=' + $evidence + '"'),
        '-C', ('"screenshotPath=' + $evidence + '"'), ('"' + $romPath + '"'))
    $proc = Start-Process -FilePath $exe -ArgumentList $opts -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -PassThru
    @{ pid=$proc.Id; executable=$exe; arguments=$opts; started_utc=[DateTime]::UtcNow.ToString('o') } |
        ConvertTo-Json | Set-Content -Encoding UTF8 $state
} else {
    $saved = Get-Content -Raw $state | ConvertFrom-Json
    $proc = Get-Process -Id $saved.pid
    if ($proc.Path -ne $saved.executable) { throw 'Process identity changed.' }
}
Start-Sleep -Seconds $WaitSeconds
$proc.Refresh()
if ($Close) {
    $closed = $proc.CloseMainWindow()
    $exited = $proc.WaitForExit(5000)
    @{ close_requested=$closed; exited=$exited; pid=$proc.Id } | ConvertTo-Json
    exit
}
$handle = $proc.MainWindowHandle
if ($handle -eq [IntPtr]::Zero) { $handle = [Gate1AWindow]::Find($proc.Id) }
if ($handle -eq [IntPtr]::Zero) { throw 'No main window; no visual observation is possible.' }
if ($Show) {
    [Gate1AWindow]::ShowWindow($handle, 4) | Out-Null
    Start-Sleep -Seconds $WaitSeconds
}
if ($Key -ne 'None') {
    $vk = @{ Return=13; Down=40; Up=38; Left=37; Right=39; X=88 }[$Key]
    [Gate1AWindow]::PostMessage($handle, 0x100, [IntPtr]$vk, [IntPtr]1) | Out-Null
    Start-Sleep -Milliseconds 120
    [Gate1AWindow]::PostMessage($handle, 0x101, [IntPtr]$vk, [IntPtr]1) | Out-Null
    Start-Sleep -Seconds $WaitSeconds
}
$rect = New-Object Gate1AWindow+Rect
[Gate1AWindow]::GetWindowRect($handle, [ref]$rect) | Out-Null
$bmp = New-Object System.Drawing.Bitmap(($rect.Right-$rect.Left), ($rect.Bottom-$rect.Top))
$graphics = [System.Drawing.Graphics]::FromImage($bmp)
$dc = $graphics.GetHdc()
try { $printed = [Gate1AWindow]::PrintWindow($handle, $dc, 2) }
finally { $graphics.ReleaseHdc($dc) }
$imagePath = Join-Path $evidence ($Capture + '.png')
$bmp.Save($imagePath, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bmp.Dispose()
@{ pid=$proc.Id; title=$proc.MainWindowTitle; key=$Key; print_window=$printed; image=$imagePath;
   observed_utc=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json
