# Run as a fresh, non-admin test account on a disposable Windows runner.
param([Parameter(Mandatory)][string]$ExpectedSid, [Parameter(Mandatory)][string]$ExpectedHash)
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if ($identity.User.Value -ne $ExpectedSid -or
    $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'A fresh standard profile is required.'
}

# CreateProcessWithLogon can inherit the parent's TEMP and profile variables.
# Use only the home and known folders assigned to the actual process identity.
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:USERNAME = $identity.Name.Split('\')[-1]
if ((Split-Path $env:USERPROFILE -Leaf) -ne $env:USERNAME) { throw 'Wrong user profile' }
$env:TEMP = $env:TMP = Join-Path $env:LOCALAPPDATA 'Temp'
[IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
Set-Location $env:USERPROFILE
$trace = Join-Path $env:USERPROFILE 'install-stage.txt'
'profile' | Set-Content $trace
$setup = Join-Path $PSScriptRoot 'setup.exe'
if ((Get-FileHash -Algorithm SHA256 $setup).Hash -ne $ExpectedHash) { throw 'Installer changed' }
$base = Join-Path $env:LOCALAPPDATA 'Programs\Study System'
if (Test-Path $base) { throw 'Profile already used' }
'install' | Set-Content $trace
$install = Start-Process $setup -ArgumentList '/S' -Wait -PassThru
"installed $($install.ExitCode)" | Set-Content $trace
if ($install.ExitCode -ne 0) { throw 'Nonzero installer exit' }
$registered = Get-ItemPropertyValue 'HKCU:\Software\StudySystem' -Name Current
if ((Split-Path $registered) -ne $base) { throw 'Unexpected location' }
$exe = Join-Path $registered 'Study System.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Study System.lnk'
if (!(Test-Path -LiteralPath $shortcut)) { throw 'Missing Start menu shortcut' }
$dir = Join-Path $env:USERPROFILE '普通账户 测试库'
New-Item -Type Directory -Path $dir | Out-Null
'startup' | Set-Content $trace
$test = Start-Process $exe -ArgumentList @('--study-smoke', ('--user-data-dir="' + $dir + '"')) -PassThru -Wait
"exited $($test.ExitCode)" | Set-Content $trace
if ($test.ExitCode -ne 0) { throw 'Nonzero application exit' }
$record = Get-Content -Raw (Join-Path $dir 'study-acceptance.json') | ConvertFrom-Json
if (!$record.packaged -or $record.operations.Count -ne 9) { throw 'Incomplete per-user startup' }
'verified' | Set-Content $trace
