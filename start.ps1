$ErrorActionPreference = 'Stop'

$appRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtimeRoot = Join-Path $appRoot 'runtime'
$runtimeExe = Join-Path $runtimeRoot 'codex-desktop.exe'
$versionFile = Join-Path $runtimeRoot 'version.txt'

$package = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
if (-not $package) {
    throw 'Codex desktop is not installed.'
}

$sourceExe = Join-Path $package.InstallLocation 'app\resources\codex.exe'
if (-not (Test-Path -LiteralPath $sourceExe)) {
    throw "Codex desktop runtime was not found: $sourceExe"
}

$installedVersion = $package.Version.ToString()
$cachedVersion = if (Test-Path -LiteralPath $versionFile) {
    (Get-Content -Raw -LiteralPath $versionFile).Trim()
} else {
    ''
}

if (-not (Test-Path -LiteralPath $runtimeExe) -or $cachedVersion -ne $installedVersion) {
    New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
    Copy-Item -LiteralPath $sourceExe -Destination $runtimeExe -Force
    Set-Content -LiteralPath $versionFile -Value $installedVersion -Encoding ASCII
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    throw 'Node.js 20 or newer is required.'
}

$env:CODEX_DESKTOP_EXE = $runtimeExe
Set-Location -LiteralPath $appRoot
& $node.Source (Join-Path $appRoot 'server.js')
