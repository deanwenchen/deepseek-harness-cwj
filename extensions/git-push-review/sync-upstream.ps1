param(
  [string]$CustomBranch = "custom/git-review",
  [switch]$PushOrigin
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

# Auto-pick Windows system proxy if HTTPS_PROXY is unset
if (-not $env:HTTPS_PROXY) {
  $ie = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
  if ($ie -and $ie.ProxyEnable -eq 1 -and $ie.ProxyServer) {
    $proxyUrl = if ($ie.ProxyServer -match "^https?://") { $ie.ProxyServer } else { "http://$($ie.ProxyServer)" }
    $env:HTTPS_PROXY = $proxyUrl
    $env:HTTP_PROXY = $proxyUrl
    Write-Host "Using system proxy: $proxyUrl" -ForegroundColor DarkGray
  }
}

$portableNode = "D:\Tools\node-v24.24.0-win-x64"
if (Test-Path "$portableNode\node.exe") {
  $env:PATH = "$portableNode;$env:PATH"
}
$env:DSH_TYPESCRIPT_COMPILER = "tsrs"
$env:DSH_GATE_CONCURRENCY = "1"

Write-Host "1/4 Fetching upstream (deepseek-ai/deepseek-harness)..." -ForegroundColor Cyan
git -C $repoRoot fetch upstream

Write-Host "2/4 Fast-forwarding local master to upstream/master..." -ForegroundColor Cyan
git -C $repoRoot checkout master
git -C $repoRoot merge --ff-only upstream/master

Write-Host "3/4 Merging master into $CustomBranch..." -ForegroundColor Cyan
git -C $repoRoot checkout $CustomBranch
git -C $repoRoot merge master --no-edit

if ($PushOrigin) {
  Write-Host "4/4 Pushing master and $CustomBranch to origin..." -ForegroundColor Cyan
  git -C $repoRoot push origin master
  git -C $repoRoot push origin $CustomBranch
} else {
  Write-Host "4/4 Sync complete locally. Re-run with -PushOrigin to push to origin." -ForegroundColor Green
}
