$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  $env:TZ = 'Africa/Cairo'
  $setupPath = '.hst-data/setup-code.txt'
  if (-not $env:HST_SETUP_CODE -and (Test-Path -LiteralPath $setupPath)) {
    $env:HST_SETUP_CODE = (Get-Content -LiteralPath $setupPath -Raw).Trim()
  }
  node -e "eval(require('node:fs').readFileSync('runtime/server.cjs','utf8'))"
  if ($LASTEXITCODE -ne 0) { throw "Platform exited with code $LASTEXITCODE" }
} finally { Pop-Location }
