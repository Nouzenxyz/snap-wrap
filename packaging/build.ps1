param([string]$Compiler = "ISCC.exe")
$ErrorActionPreference = "Stop"
Push-Location (Split-Path $PSScriptRoot)
try {
    $project = (Get-Location).Path
    python -m PyInstaller --clean --noconfirm --windowed --icon "$project/ui/snap-wrap.ico" --onedir --name SnapWrap --paths $project --add-data "$project/ui;ui" --specpath build desktop/main.py
    if ($LASTEXITCODE) { throw "Application build failed." }
    & $Compiler packaging/SnapWrap.iss
    if ($LASTEXITCODE) { throw "Installer build failed." }
} finally {
    Pop-Location
}
