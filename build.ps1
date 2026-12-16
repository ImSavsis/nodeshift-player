$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
function Confirm-BuildStep([string]$StepName) {
    if ($LASTEXITCODE -ne 0) { throw "Build step failed - $StepName" }
}
if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd')) {
    npm.cmd ci
    Confirm-BuildStep 'npm ci'
}
npm.cmd run build
Confirm-BuildStep 'frontend'
Push-Location server
try {
    go test ./...
    Confirm-BuildStep 'Go tests'
    go build -trimpath -ldflags '-s -w' -o ../src-tauri/target/release/nodeshift-server.exe .
    Confirm-BuildStep 'Go API'
} finally { Pop-Location }
Push-Location src-tauri
try {
    cargo build --release --locked -j 5
    Confirm-BuildStep 'Rust client'
} finally { Pop-Location }
New-Item -ItemType Directory -Force release | Out-Null
Copy-Item -LiteralPath 'src-tauri/target/release/nodeshift.exe' -Destination 'release/nodeshift.pw.exe'
Copy-Item -LiteralPath 'src-tauri/target/release/nodeshift-server.exe','README.md' -Destination release
Copy-Item -LiteralPath 'node_modules/@fontsource-variable/inter/LICENSE' -Destination release/Inter-license.txt
Copy-Item -LiteralPath 'node_modules/@fontsource-variable/unbounded/LICENSE' -Destination release/Unbounded-license.txt
$ver = (Get-Content -Raw 'src-tauri/Cargo.toml' | Select-String 'version\s*=\s*"([^"]+)"').Matches[0].Groups[1].Value
$latestJson = @{
    version = $ver
    url = "https://dl.nodeshift.pw/nodeshift.pw.exe?v=$ver"
    notes = 'Управление SoundCloud и Deezer из плеера NodeShift, общая очередь и мини-плеер'
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'release/latest.json'), $latestJson, [System.Text.UTF8Encoding]::new($false))
$makensis = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'
if (Test-Path -LiteralPath $makensis) {
    Push-Location deploy
    try {
        & $makensis "/DVER=$ver" windows.nsi
        Confirm-BuildStep 'NSIS installer'
    } finally { Pop-Location }
}
Write-Output 'release/nodeshift.pw.exe'