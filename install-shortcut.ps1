$ErrorActionPreference = 'Stop'

$appRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $appRoot 'ChatTaskManager.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    throw 'ChatTaskManager.exe was not found.'
}

$programs = [Environment]::GetFolderPath('Programs')
$shortcutName = -join [char[]](0x5BF9, 0x8BDD, 0x8BB0, 0x5F55, 0x7BA1, 0x7406, 0x5668)
$shortcutPath = Join-Path $programs ($shortcutName + '.lnk')
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = $appRoot
$shortcut.IconLocation = "$exe,0"
$shortcut.Description = 'Open the Codex chat task manager'
$shortcut.Save()

Write-Host 'Start menu shortcut created.'
