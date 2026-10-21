# Lanzador de tdn-explorer para PowerShell. Solo Node (o Bun).
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$TdnJs = Join-Path $ScriptDir "tdn.mjs"

if (Get-Command bun -ErrorAction SilentlyContinue) {
    & bun $TdnJs @args
} elseif (Get-Command node -ErrorAction SilentlyContinue) {
    & node $TdnJs @args
} else {
    Write-Error "Error: tdn-explorer necesita Node.js 18 o superior (o Bun)."
    exit 1
}
exit $LASTEXITCODE
