param([string]$EvidenceDirectory = 'reviews/1A/alfe-20261130')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$env:GIT_OPTIONAL_LOCKS = '0'
$environment = [ordered]@{
    date_local = '2026-11-30'
    timezone = 'America/Toronto'
    observed_utc = [DateTime]::UtcNow.ToString('o')
    os = (Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture)
    cpu = (Get-CimInstance Win32_Processor | Select-Object Name)
    memory_bytes = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
    disk = (Get-PSDrive C | Select-Object Used,Free)
    powershell = $PSVersionTable.PSVersion.ToString()
    git = (git --version)
    python = (python --version)
    dotnet_sdks = @(dotnet --list-sdks)
    dotnet_x86_runtimes = @(& 'C:/Program Files (x86)/dotnet/dotnet.exe' --list-runtimes)
    cmake = @(& 'C:/Program Files/Microsoft Visual Studio/18/Community/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe' --version)
    root_commit = (git rev-parse HEAD)
    staged = @(git diff --cached --name-only)
}
$environment | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory 'environment.json')
$paths = @('roms/Dragon Ball Z - The Legacy of Goku II (USA).gba',
    "$EvidenceDirectory/probe.png", 'assets/original/probe.png', 'assets/remastered/probe.glb',
    'references/probe.png', 'third_party/gate1a-alfe/Legacy/README.md', '.build/gate1a-alfe/probe.exe')
git check-ignore -v -- $paths | Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory 'ignore-check.log')
if ($LASTEXITCODE -ne 0) { throw 'Ignore check failed.' }
git status --short --untracked-files=all | Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory 'git-status.log')
git diff --cached --name-only | Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory 'staged-files.log')
git ls-files --cached --ignored --exclude-standard | Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory 'tracked-ignored-files.log')
foreach ($name in @('Legacy','DragonByteZ')) {
    git -C "third_party/gate1a-alfe/$name" show -s --format=fuller HEAD |
        Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory "$name-commit.log")
    git -C "third_party/gate1a-alfe/$name" status --short |
        Set-Content -Encoding UTF8 (Join-Path $EvidenceDirectory "$name-source-status.log")
}
Write-Output 'Environment, source pins, ignore checks and Git state recorded.'
