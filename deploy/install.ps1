<#
.SYNOPSIS
  Install HATS on this machine from the published images.

.DESCRIPTION
  Needs only Docker Desktop. Creates the installation folder, fetches the
  compose file, writes .env, downloads voices, and starts everything. Safe to
  run again: it updates the compose file and images, and leaves .env and the
  data folder alone.

    powershell -ExecutionPolicy Bypass -File install.ps1
    powershell -ExecutionPolicy Bypass -File install.ps1 -Dir D:\hats -Version 0.1.3

  The repository and images are public, so no GitHub account is needed.
#>
param(
  [string]$Dir = 'C:\hats',
  [string]$Version = 'latest',
  [string]$Ref = 'main',
  [string[]]$Voices = @(
    'en_GB-semaine-medium', 'en_GB-vctk-medium', 'en_GB-alan-medium',
    'en_GB-jenny_dioco-medium', 'en_GB-northern_english_male-medium',
    'en_GB-southern_english_female-low'
  ),
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
# Windows PowerShell redraws a progress bar per packet, which makes large
# downloads — voices are 60 MB each — many times slower.
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Repo = 'rockcat/HATS'

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host $text -ForegroundColor Red; exit 1 }

# Runs docker, and is true when it succeeds. Docker writes warnings and progress
# to stderr, which Windows PowerShell can turn into errors that the 'Stop' below
# would end the script on, so only its exit code counts.
function Invoke-Docker([switch]$Quiet) {
  $ErrorActionPreference = 'Continue'
  if ($Quiet) { & docker @args *> $null } else { & docker @args | Out-Host }
  return $LASTEXITCODE -eq 0
}

# ── This script, kept up to date ─────────────────────────────────────────────
# A copy saved earlier fetches the current one, saves it over itself and runs
# it instead, so its steps match the compose file it is about to download.
$current = $null
if (-not $env:HATS_SELF_UPDATED -and $PSCommandPath) {
  $latest = Join-Path ([IO.Path]::GetTempPath()) "hats-install-$PID.ps1"
  try {
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/$Repo/$Ref/deploy/install.ps1" -OutFile $latest -UseBasicParsing
    if ((Get-FileHash $latest).Hash -ne (Get-FileHash $PSCommandPath).Hash) { $current = $latest }
  } catch {
    Write-Host 'install.ps1: could not check for a newer version, so carrying on with this one'
  }
}
if ($current) {
  try { Copy-Item $current $PSCommandPath -Force; Write-Host 'install.ps1: updated to the current version' }
  catch { Write-Host 'install.ps1: running the current version (could not save it over this copy)' }
  $env:HATS_SELF_UPDATED = '1'
  & $current @PSBoundParameters
  exit $LASTEXITCODE
}

# ── Docker ───────────────────────────────────────────────────────────────────
Step 'Checking Docker'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Fail 'Docker is not installed. Install Docker Desktop first: https://www.docker.com/products/docker-desktop/'
}
if (-not (Invoke-Docker -Quiet info)) { Fail 'Docker is installed but not running. Start Docker Desktop and run this again.' }
if (-not (Invoke-Docker -Quiet compose version)) { Fail 'This Docker has no "docker compose". Update Docker Desktop.' }

# ── Files ────────────────────────────────────────────────────────────────────
Step "Installing into $Dir"
New-Item -ItemType Directory -Force (Join-Path $Dir 'data\piper_voices') | Out-Null

function Get-RepoFile($path, $dest) {
  $url = "https://raw.githubusercontent.com/$Repo/$Ref/$path"
  try { Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing }
  catch { Fail "Could not download $path from $Repo ($Ref): $($_.Exception.Message)" }
}

$compose = Join-Path $Dir 'docker-compose.yml'
if (Test-Path $compose) { Copy-Item $compose "$compose.previous" -Force }
Get-RepoFile 'deploy/docker-compose.yml' $compose
Write-Host 'docker-compose.yml: up to date'

# A random password of 20 letters and digits. Bytes that would favour some
# characters over others are thrown away rather than wrapped round.
function New-RandomPassword {
  $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $byte = New-Object byte[] 1
  $out = ''
  while ($out.Length -lt 20) {
    $rng.GetBytes($byte)
    if ($byte[0] -lt 248) { $out += $chars[$byte[0] % 62] }
  }
  $out
}

$envFile = Join-Path $Dir '.env'
$adminPassword = $null
if (Test-Path $envFile) {
  Write-Host '.env: kept as it is'
} else {
  Get-RepoFile 'deploy/.env.example' $envFile
  $anthropic = Read-Host 'Anthropic API key (Enter to fill in later)'
  # Never a known default: the dashboard is reachable from the network.
  $adminPassword = New-RandomPassword
  $text = Get-Content $envFile -Raw
  if ($anthropic) { $text = $text -replace '(?m)^ANTHROPIC_API_KEY=.*$', "ANTHROPIC_API_KEY=$anthropic" }
  $text = $text -replace '(?m)^HATS_ADMIN_PASSWORD=.*$', "HATS_ADMIN_PASSWORD=$adminPassword"
  $text = $text -replace '(?m)^HATS_VERSION=.*$', "HATS_VERSION=$Version"
  [IO.File]::WriteAllText($envFile, $text)
  Write-Host ".env: written. Add your other keys to $envFile"
}

# The runner token: what runners show the services to prove they belong here.
# Made once, for a new .env or one from before it existed, and kept after.
$text = Get-Content $envFile -Raw
if ($text -notmatch '(?m)^HATS_RUNNER_TOKEN=\S') {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $runnerToken = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
  if ($text -match '(?m)^HATS_RUNNER_TOKEN=') {
    $text = $text -replace '(?m)^HATS_RUNNER_TOKEN=.*$', "HATS_RUNNER_TOKEN=$runnerToken"
  } else {
    $text = $text.TrimEnd() + "`n`n# What runners show the services to prove they belong to this installation.`nHATS_RUNNER_TOKEN=$runnerToken`n"
  }
  [IO.File]::WriteAllText($envFile, $text)
  Write-Host '.env: runner token made'
}

# ── Voices ───────────────────────────────────────────────────────────────────
# Piper voices are named <lang>_<REGION>-<name>-<quality>, which is also
# their path in the published collection.
Step 'Voices'
$voiceDir = Join-Path $Dir 'data\piper_voices'
foreach ($voice in $Voices) {
  $parts = $voice -split '-'
  if ($parts.Count -ne 3) { Write-Host "  $voice is not a Piper voice name, skipped"; continue }
  $locale, $name, $quality = $parts
  $lang = ($locale -split '_')[0]
  $base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/$lang/$locale/$name/$quality/$voice"
  foreach ($ext in '.onnx.json', '.onnx') {
    $dest = Join-Path $voiceDir "$voice$ext"
    if (Test-Path $dest) { continue }
    Write-Host "  downloading $voice$ext"
    try { Invoke-WebRequest -Uri "$base$ext" -OutFile $dest -UseBasicParsing }
    catch { Remove-Item $dest -ErrorAction SilentlyContinue; Write-Host "  could not download $voice$ext" -ForegroundColor Yellow }
  }
}

# ── Images ───────────────────────────────────────────────────────────────────
Step 'Pulling images'
if (-not (Invoke-Docker compose -f $compose pull)) { Fail 'Could not pull the images.' }

function Show-Password {
  if (-not $adminPassword) { return }
  Write-Host @"

Sign in as admin, with this password:

  $adminPassword

It is also in $envFile. Change it in the dashboard: Settings, Users.
"@ -ForegroundColor Yellow
}

if ($NoStart) { Show-Password; Write-Host "`nInstalled. Start it with: docker compose -f $compose up -d --remove-orphans"; exit 0 }

Step 'Starting'
# --remove-orphans retires what an older installation ran and this one does
# not, such as its single runner.
if (-not (Invoke-Docker compose -f $compose up -d --remove-orphans)) { Fail 'Could not start the containers.' }

Write-Host 'Waiting for the launcher...'
$up = $false
for ($i = 0; $i -lt 60 -and -not $up; $i++) {
  try { Invoke-WebRequest 'http://localhost:4000/api/v1/health' -UseBasicParsing -TimeoutSec 3 | Out-Null; $up = $true }
  catch { Start-Sleep 3 }
}
if (-not $up) { Fail "The launcher has not answered after 3 minutes. See: docker compose -f $compose logs runner-manager" }

Write-Host @"

HATS is running.

  Launcher           http://localhost:4000
  Agent Template Library      http://localhost:4001
  Project Designer   http://localhost:4003
  Project View       http://localhost:4007

The launcher lists every project. Each runs on a runner of its own: start
one there and open it. Create a project there too, or import one exported
from another machine.

Update later by running this script again.
"@ -ForegroundColor Green
Show-Password
