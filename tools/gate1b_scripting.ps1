param([string]$Code)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$state = Get-Content -Raw (Join-Path $PSScriptRoot '../reviews/1B/mgba-process.json') | ConvertFrom-Json
$proc = Get-Process -Id $state.pid
if ($proc.Path -ne $state.executable) { throw 'Emulator process identity changed' }
$pidCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$state.pid)
$windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$pidCondition)
$scriptWindow = $windows | Where-Object { $_.Current.Name -eq 'Scripting' }
if (-not $scriptWindow) {
    $main = $windows | Where-Object { $_.Current.Name -like 'mGBA - DBZ*' }
    $toolsMenu = $main.FindFirst([System.Windows.Automation.TreeScope]::Descendants,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'Tools')))
    $toolsMenu.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
    $entry = $main.FindFirst([System.Windows.Automation.TreeScope]::Descendants,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'Scripting...')))
    $entry.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 300
    $scriptWindow = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$pidCondition) | Where-Object { $_.Current.Name -eq 'Scripting' }
}
$elements = $scriptWindow.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$prompt = $elements | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and -not $_.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.IsReadOnly }
if (@($prompt).Count -ne 1) { throw 'Expected exactly one editable scripting prompt' }
$prompt.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Code)
$button = $elements | Where-Object { $_.Current.Name -eq 'Run' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button }
$button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Output "Executed local mGBA scripting prompt: $Code"
