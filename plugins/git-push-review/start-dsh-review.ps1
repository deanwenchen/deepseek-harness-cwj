param(
  [int]$WebPort = 3080,
  [int]$ReviewPort = 3081,
  [switch]$OpenBrowser
)

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$patchFile = Join-Path $PSScriptRoot "cordis.yml"

$portableNode = "D:\Tools\node-v24.24.0-win-x64"
if (Test-Path "$portableNode\node.exe") {
  $env:PATH = "$portableNode;$env:PATH"
}

if (-not $env:DSH_HOME) {
  $env:DSH_HOME = Join-Path $repoRoot ".dsh-home-local"
}
New-Item -ItemType Directory -Force -Path $env:DSH_HOME | Out-Null
$env:DSH_GIT_REVIEW_PORT = "$ReviewPort"

Set-Location $repoRoot
$openFlag = if ($OpenBrowser) { "" } else { "--no-open" }
Write-Host "Starting DSH Web (UI: http://127.0.0.1:$WebPort | Git Review Ingress: http://127.0.0.1:$ReviewPort)..." -ForegroundColor Cyan
cmd /c "pnpm dsh web --patch `"$patchFile`" --port $WebPort $openFlag"
