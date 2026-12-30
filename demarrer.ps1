# Lance l'API et l'interface de RetinaScan, puis ouvre le navigateur. Ctrl+C arrête l'ensemble.
param([int]$Port = 8000, [int]$Web = 5173, [switch]$SansNavigateur)
Set-Location $PSScriptRoot
$python = ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) { Write-Host "Environnement absent : voir la partie Installation du README."; exit 1 }
if (-not (Test-Path "frontend\node_modules")) { Write-Host "Interface non installée : cd frontend ; npm install"; exit 1 }
foreach ($p in $Port, $Web) {
    if (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) {
        Write-Host "Le port $p est déjà utilisé par un autre programme. Arrêtez-le, ou choisissez d'autres ports : .\demarrer.ps1 -Port 8010 -Web 5180"; exit 1
    }
}
if (-not (Get-ChildItem "outputs\runs\*\best.pt" -ErrorAction SilentlyContinue)) {
    Write-Host "Attention : aucun modèle dans outputs\runs, l'analyse d'images ne fonctionnera pas." -ForegroundColor Yellow
}
$env:PFA_API_URL = "http://127.0.0.1:$Port"
# --reload : une mise à jour du dossier api est prise en compte sans relancer
$api = Start-Process $python -ArgumentList "-m", "uvicorn", "api.main:app", "--port", $Port, "--reload", "--reload-dir", "api" -NoNewWindow -PassThru
$options = @("--port", $Web, "--strictPort"); if (-not $SansNavigateur) { $options += "--open" }
try {
    Write-Host "Démarrage de l'API..."
    for ($i = 0; $i -lt 60 -and -not $api.HasExited -and -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
    if ($api.HasExited) { Write-Host "L'API n'a pas démarré : voir le message ci-dessus."; exit 1 }
    Set-Location frontend; & npm.cmd run dev -- @options
}
finally { Set-Location $PSScriptRoot; & taskkill.exe /PID $api.Id /T /F | Out-Null }
