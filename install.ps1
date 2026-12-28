# OpenDex installer for Windows PowerShell
# Usage: irm https://raw.githubusercontent.com/nimation12-glitch/OpenDex/main/install.ps1 | iex
$ErrorActionPreference = "Stop"
$repo = "nimation12-glitch/OpenDex"
$installDir = "$env:USERPROFILE\.opendex"

function Say($msg, $color = "White") { Write-Host "  $msg" -ForegroundColor $color }

Write-Host ""
Write-Host "  OPENDEX  Windows installer" -ForegroundColor Cyan
Write-Host ""

# 1. Bun
$bun = Get-Command bun -ErrorAction SilentlyContinue
if ($bun) { Say "bun found: $($bun.Source)" Green }
else {
  Say "Installing bun..."
  if (Get-Command powershell -ErrorAction SilentlyContinue) {
    try {
      iwr https://bun.sh/install.ps1 -UseBasicParsing | iex
    } catch {
      Say "bun.sh installer failed, trying npm..." Yellow
      $npm = Get-Command npm -ErrorAction SilentlyContinue
      if ($npm) { npm install -g bun } else { Say "No bun and no npm. Install bun: https://bun.sh" Red; exit 1 }
    }
  }
  $env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"
  $bun = Get-Command bun -ErrorAction SilentlyContinue
  if (-not $bun) { Say "Bun install failed. Install manually: https://bun.sh" Red; exit 1 }
}

# 2. Clone / update repo
if (Test-Path "$installDir\.git") {
  Say "Updating OpenDex..."
  Set-Location $installDir; git pull --quiet
} else {
  Say "Cloning OpenDex to $installDir..."
  if (Test-Path $installDir) { Remove-Item $installDir -Recurse -Force }
  git clone --quiet "https://github.com/$repo.git" $installDir
}

# 3. Install dependencies
Set-Location $installDir
Say "Installing dependencies..."
bun install --quiet

# 4. Global `opendex` command
$binLink = "$env:USERPROFILE\.bun\bin\opendex.cmd"
New-Item -ItemType Directory -Force -Path (Split-Path $binLink) | Out-Null
Set-Content -Path $binLink -Value "@echo off`r`nbun run `"$installDir\index.tsx`" %*" -Encoding ASCII
Say "opendex command installed -> $binLink" Green

Write-Host ""
Say "Done! Open a NEW terminal and run:  opendex setup" Green
Write-Host ""
