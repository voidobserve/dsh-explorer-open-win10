# dsh-explorer-open-win10 read-only diagnostic.
# Prints what is needed to tell why "Open with dsh" is missing or not responding.
# Changes nothing: only reads registry, files, events and package manifests.
#
# Usage (PowerShell 7 or Windows PowerShell 5.1):
#   pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\diagnose-windows.ps1

$ErrorActionPreference = 'Continue'

function Write-Head([string] $title) {
  Write-Host ''
  Write-Host "== $title" -ForegroundColor Cyan
}

$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
# The plugin runtime and launch.ps1 intentionally use %USERPROFILE%\.dsh\dsh-explorer-open
# (upstream compatibility), independently of DSH_HOME. Profiles still live under DSH_HOME.
$runtimeDir = Join-Path $env:USERPROFILE '.dsh\dsh-explorer-open'
$regKeys = @(
  'HKCU\Software\Classes\Directory\Background\shell\OpenWithDsh',
  'HKCU\Software\Classes\Directory\shell\OpenWithDsh',
  'HKCU\Software\Classes\*\shell\OpenWithDsh'
)

Write-Head 'system'
"os      : " + (Get-CimInstance Win32_OperatingSystem).Caption + ' (build ' + [Environment]::OSVersion.Version.Build + ')'
"pwsh    : " + $PSVersionTable.PSVersion
"user    : " + $env:USERNAME
"dsh_home: " + $dshHome
if ([Environment]::OSVersion.Version.Build -lt 22000) {
  Write-Host 'note    : Windows 10 -> classic context menu only (this fork does not install MSIX).'
} else {
  Write-Host 'note    : Windows 11 -> this fork still only installs the classic context menu.'
}

Write-Head 'DSH processes and install'
foreach ($p in (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like '*DeepSeek*' -or $_.ProcessName -like '*dsh*' })) {
  "process : {0} (pid {1}) -> {2}" -f $p.ProcessName, $p.Id, $p.Path
}
$candidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'),
  (Join-Path $env:ProgramFiles 'DeepSeek Harness\DeepSeek Harness.exe'),
  'D:\deepseek harness\DeepSeek Harness.exe',
  'D:\app\deepseek harness\DeepSeek Harness.exe'
)
foreach ($c in $candidates) {
  if (Test-Path -LiteralPath $c) {
    "app     : $c (product " + (Get-Item -LiteralPath $c).VersionInfo.ProductVersion + ')'
  }
}

Write-Head 'DSH profiles: package, bundles and installed copy'
$profilesDir = Join-Path $dshHome 'profiles'
if (Test-Path -LiteralPath $profilesDir) {
  foreach ($dir in (Get-ChildItem -LiteralPath $profilesDir -Directory -ErrorAction SilentlyContinue)) {
    $manifest = Join-Path $dir.FullName 'package.json'
    if (-not (Test-Path -LiteralPath $manifest)) { "profile : $($dir.Name) (no package.json)"; continue }
    # Explicit UTF8: Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI.
    $json = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 -ErrorAction SilentlyContinue | ConvertFrom-Json
    "profile : $($dir.Name)"
    foreach ($n in @('dsh-explorer-open-win10', '@reed-io/dsh-explorer-open', 'dsh-explorer-open')) {
      $dep = $json.dependencies.PSObject.Properties[$n]
      if ($dep) {
        $listed = (@($json.dsh.profile.bundles) -contains $n)
        $link = Join-Path $dir.FullName ('node_modules\' + $n)
        "  dependency : $n = $($dep.Value)"
        "  in bundles : $listed"
        "  node_modules present : " + (Test-Path -LiteralPath $link)
        $pluginManifest = Join-Path $link 'package.json'
        if (Test-Path -LiteralPath $pluginManifest) {
          $pm = Get-Content -LiteralPath $pluginManifest -Raw -Encoding UTF8 | ConvertFrom-Json
          "  installed version : $($pm.version)  engines.dsh: $($pm.engines.dsh)"
        }
      }
    }
  }
} else {
  "profiles dir missing: $profilesDir"
}

Write-Head 'runtime files'
if (Test-Path -LiteralPath $runtimeDir) {
  foreach ($name in @('dsh-launch.exe', 'launch.ps1', 'dsh.ico', 'config.json', 'pending.json', 'trace.log', 'NEED-TRUST.txt', '.trust-prompt')) {
    $p = Join-Path $runtimeDir $name
    $item = Get-Item -LiteralPath $p -ErrorAction SilentlyContinue
    "  {0,-18} {1}" -f $name, $(if ($item) { 'present ' + $item.Length + ' bytes, mtime ' + $item.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') } else { 'absent' })
  }
  $cfg = Join-Path $runtimeDir 'config.json'
  if (Test-Path -LiteralPath $cfg) {
    try { "  config.exe : " + (Get-Content -LiteralPath $cfg -Raw -Encoding UTF8 | ConvertFrom-Json).exe } catch { '  config.exe : unreadable' }
  }
} else {
  "runtime dir missing: $runtimeDir"
}

Write-Head 'classic context-menu registry keys'
foreach ($key in $regKeys) {
  $out = & reg.exe query $key /ve 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $out) { "  MISSING : $key"; continue }
  "  KEY : $key"
  $cmd = & reg.exe query "$key\command" /ve 2>$null
  if ($cmd) { ($cmd | Select-String -Pattern 'REG_SZ|REG_EXPAND_SZ' | Select-Object -First 1).Line.Trim() } else { '    command MISSING' }
  $ms = & reg.exe query $key /v MultiSelectModel 2>$null
  if ($ms) { ($ms | Select-String -Pattern 'Player' | Select-Object -First 1).Line.Trim() }
}

Write-Head 'PowerShell events mentioning launch.ps1 (last 2 hours)'
try {
  $since = (Get-Date).AddHours(-2)
  $events = @(Get-WinEvent -FilterHashtable @{ LogName = 'Windows PowerShell'; StartTime = $since } -ErrorAction Stop |
    Where-Object { $_.Message -match 'launch\.ps1' -and $_.Id -in 400, 403 } | Select-Object -First 8)
  if ($events.Count -eq 0) {
    '  no launch.ps1 events in the last 2 hours'
  } else {
    foreach ($e in $events) {
      $m = ($e.Message -replace '\s+', ' ')
      $i = $m.IndexOf('HostApplication=')
      "  {0} id={1} {2}" -f $e.TimeCreated.ToString('HH:mm:ss'), $e.Id, $(if ($i -ge 0) { $m.Substring($i, [Math]::Min(200, $m.Length - $i)) } else { $m.Substring(0, [Math]::Min(120, $m.Length)) })
    }
  }
} catch {
  '  event log unavailable (or no matching events): ' + $_.Exception.Message
}

Write-Head 'trace.log (last 6 lines)'
$trace = Join-Path $runtimeDir 'trace.log'
if (Test-Path -LiteralPath $trace) {
  Get-Content -LiteralPath $trace -Tail 6 -Encoding UTF8
} else {
  '  no trace.log yet'
}

Write-Host ''
Write-Host 'Reminder: if trace.log has no new poll served after clicking, restart Explorer (old process may cache the old verb) or check PowerShell events above.' -ForegroundColor Yellow
Write-Host 'Done (read-only).' -ForegroundColor Yellow
