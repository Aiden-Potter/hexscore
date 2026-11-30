$ErrorActionPreference = 'Stop'
$projectDirectory = $PSScriptRoot
$appPort = if ($env:HEXSCORE_PORT) { $env:HEXSCORE_PORT } else { '4878' }
$appUrl = "http://127.0.0.1:$appPort"
$isRunning = $false
try {
    $health = Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 2
    if ($health.app -ne 'hexscore-local') { throw 'The configured port belongs to another app.' }
    $isRunning = $true
} catch {}
if (-not $isRunning) {
    $nodeCommand = Get-Command node -ErrorAction Stop
    $localData = Join-Path $projectDirectory 'data'
    New-Item -ItemType Directory -Path $localData -Force | Out-Null
    Start-Process -FilePath $nodeCommand.Source -ArgumentList 'server.mjs' -WorkingDirectory $projectDirectory -WindowStyle Hidden -RedirectStandardOutput (Join-Path $localData 'server.log') -RedirectStandardError (Join-Path $localData 'server-error.log') | Out-Null
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 250
        try {
            $health = Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 1
            if ($health.app -eq 'hexscore-local') { $isRunning = $true; break }
        } catch {}
    }
}
if (-not $isRunning) { throw 'The local service did not start. Check data/server-error.log.' }
Start-Process $appUrl
