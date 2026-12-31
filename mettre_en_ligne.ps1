# Met RetinaScan en ligne : le site sur Vercel, l'API sur ce PC derrière un tunnel Cloudflare. Ctrl+C coupe l'accès.
# -SansVercel : ouvre seulement le tunnel, pour l'essayer.
param([int]$Port = 8020, [switch]$SansVercel)
Set-Location $PSScriptRoot
$python = ".venv\Scripts\python.exe"
$site = Join-Path $env:LOCALAPPDATA "RetinaScan\retinascan"      # hors du dépôt Git ; le nom du dossier devient celui du projet Vercel
function Stop-Launch($text) { Write-Host $text -ForegroundColor Yellow; exit 1 }
if (-not (Test-Path $python)) { Stop-Launch "Environnement absent : voir la partie Installation du README." }
if (-not (Test-Path "frontend\node_modules")) { Stop-Launch "Interface non installée : cd frontend ; npm install" }
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { Stop-Launch "Installez d'abord Cloudflare Tunnel : winget install --id Cloudflare.cloudflared" }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { Stop-Launch "Le port $Port est déjà utilisé. Si RetinaScan est déjà en ligne, faites Ctrl+C dans son ancienne fenêtre, puis relancez : sinon le site garde les anciennes réponses. Autre programme : .\mettre_en_ligne.ps1 -Port 8021" }
if (-not (Get-ChildItem "outputs\runs\*\best.pt" -ErrorAction SilentlyContinue)) { Write-Host "Attention : aucun modèle dans outputs\runs, l'analyse d'images ne fonctionnera pas." -ForegroundColor Yellow }

if (-not $SansVercel) {
    & npx.cmd --yes vercel whoami
    if ($LASTEXITCODE -ne 0) { & npx.cmd --yes vercel login; if ($LASTEXITCODE -ne 0) { Stop-Launch "Connexion à Vercel impossible." } }
}

$old = $env:PFA_CLINIC_DIR, $env:PFA_ONLINE
$env:PFA_CLINIC_DIR = Join-Path $PSScriptRoot "outputs\clinic_demo"      # jamais la base habituelle de la clinique
$env:PFA_ONLINE = "1"
$journal = Join-Path $env:TEMP "retinascan-tunnel-$PID.log"
$api = $null; $tunnel = $null
try {
    Write-Host "Démarrage de l'API..."
    # --reload : une mise à jour du dossier api est prise en compte sans relancer
    $api = Start-Process $python -ArgumentList "-m", "uvicorn", "api.main:app", "--port", $Port, "--reload", "--reload-dir", "api", "--log-level", "warning" -NoNewWindow -PassThru
    $ready = $false; $end = (Get-Date).AddMinutes(4)      # le port s'ouvre avant que l'API soit prête : on attend sa réponse
    while (-not $ready -and -not $api.HasExited -and (Get-Date) -lt $end) {
        Start-Sleep 1
        try { $ready = (Invoke-RestMethod "http://127.0.0.1:$Port/api/health" -TimeoutSec 5).status -eq "ok" } catch { }
    }
    if (-not $ready) { Stop-Launch "L'API n'a pas démarré : voir le message ci-dessus." }

    Write-Host "Ouverture du tunnel Cloudflare..."
    $tunnel = Start-Process cloudflared -ArgumentList "tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:$Port" -RedirectStandardError $journal -WindowStyle Hidden -PassThru
    $url = $null
    for ($i = 0; $i -lt 60 -and -not $tunnel.HasExited; $i++) {
        Start-Sleep 1
        $log = "$(Get-Content $journal -Raw -ErrorAction SilentlyContinue)"
        if ($log -match "Registered tunnel connection" -and $log -match "https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com") { $url = $Matches[0]; break }
    }
    if (-not $url) { Get-Content $journal -Tail 8 -ErrorAction SilentlyContinue; Stop-Launch "Le tunnel ne s'est pas ouvert. Vérifiez la connexion Internet, puis relancez." }
    # Cloudflare met de quelques secondes à plusieurs minutes à publier la nouvelle adresse : avant, le site afficherait « ne répond pas »
    $name = ([Uri]$url).Host; $ok = $false; $end = (Get-Date).AddMinutes(30); $told = $false
    while (-not $ok -and (Get-Date) -lt $end -and -not $tunnel.HasExited -and -not $api.HasExited) {
        Start-Sleep 5
        try { $ok = @((Invoke-RestMethod "https://dns.google/resolve?name=$name&type=A" -TimeoutSec 10).Answer | Where-Object { $_ }).Count -gt 0 } catch { }
        if (-not $ok) { try { $ok = (Invoke-RestMethod "$url/api/health" -TimeoutSec 10).status -eq "ok" } catch { } }
        if (-not $ok -and -not $told) { Write-Host "Cloudflare prépare l'adresse. Cela peut prendre plusieurs minutes, laissez la fenêtre ouverte..." -ForegroundColor Yellow; $told = $true }
    }
    if (-not $ok) { Stop-Launch "Cloudflare n'a pas publié l'adresse du tunnel. Relancez .\mettre_en_ligne.ps1 dans quelques minutes." }
    Write-Host "Tunnel ouvert : $url"

    if (-not $SansVercel) {
        Write-Host "Envoi du site sur Vercel..."
        New-Item -ItemType Directory -Force $site | Out-Null
        Push-Location frontend
        & npm.cmd run build -- --outDir (Join-Path $site "public") --emptyOutDir
        $built = $LASTEXITCODE
        Pop-Location
        if ($built -ne 0) { Stop-Launch "La construction du site a échoué : voir le message ci-dessus." }
        # Vercel transmet /api à ce PC : le navigateur ne voit qu'une seule adresse, les cookies restent valables
        $config = @{ framework = $null; buildCommand = ""; installCommand = ""; outputDirectory = "public"; rewrites = @(@{ source = "/api/:path*"; destination = "$url/api/:path*" }) }
        [IO.File]::WriteAllText((Join-Path $site "vercel.json"), ($config | ConvertTo-Json -Depth 5))
        Push-Location $site
        & npx.cmd --yes vercel deploy --prod --yes
        $sent = $LASTEXITCODE
        Pop-Location
        if ($sent -ne 0) { Stop-Launch "L'envoi sur Vercel a échoué : voir le message ci-dessus." }
        Write-Host "`nRetinaScan est en ligne. Son adresse fixe est affichée ci-dessus et sur vercel.com, projet retinascan, « Domains »." -ForegroundColor Green
    }
    if ((Invoke-RestMethod "http://127.0.0.1:$Port/api/auth/status").first) {
        Write-Host "Aucun compte administrateur : créez-le tout de suite dans l'espace admin du site. Le premier visiteur qui le fait devient administrateur." -ForegroundColor Yellow
    }
    Write-Host "Laissez cette fenêtre ouverte et le PC allumé, sans mise en veille. Ctrl+C coupe l'accès."
    while (-not $api.HasExited -and -not $tunnel.HasExited) { Start-Sleep 2 }
    Write-Host "L'API ou le tunnel s'est arrêté : relancez .\mettre_en_ligne.ps1" -ForegroundColor Yellow
}
finally {
    foreach ($p in $api, $tunnel) { if ($p -and -not $p.HasExited) { & taskkill.exe /PID $p.Id /T /F | Out-Null } }
    $env:PFA_CLINIC_DIR, $env:PFA_ONLINE = $old
    Remove-Item $journal -ErrorAction SilentlyContinue
}
