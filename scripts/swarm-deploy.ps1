<#
  Deploys the Swarm stack on Docker Desktop (single-node Swarm) for a demo.
  Usage (PowerShell, from the repo root):
    .\scripts\swarm-deploy.ps1            # init swarm if needed, create secrets from .env, deploy
    .\scripts\swarm-deploy.ps1 -Remove    # remove the stack (secrets and volume are kept)

  Requires images built locally first:  docker compose build
  Uses DB_PASSWORD / DB_ROOT_PASSWORD from .env to create the Swarm secrets.
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

if ($Remove) {
  docker stack rm taskmgr
  Write-Host "Stack removal requested. Secrets and the db_data volume are kept."
  exit 0
}

# Load .env into this process (stack deploy does not read .env itself).
if (-not (Test-Path .env)) { throw ".env not found. Copy .env.example to .env first." }
Get-Content .env | Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2
  Set-Item -Path "Env:$($k.Trim())" -Value $v.Trim()
}

$state = docker info --format '{{.Swarm.LocalNodeState}}'
if ($state -ne 'active') {
  Write-Host "Initialising single-node Swarm..."
  docker swarm init | Out-Null
}

$node = docker node ls --filter role=manager --format '{{.Hostname}}' | Select-Object -First 1
docker node update --label-add taskmgr.db=true $node | Out-Null

# PowerShell pipes add a trailing newline, so each secret is written via a temp
# file to keep the exact value (the backend trims it anyway).
foreach ($pair in @(@('taskmgr_db_password', $env:DB_PASSWORD), @('taskmgr_db_root_password', $env:DB_ROOT_PASSWORD))) {
  docker secret inspect $pair[0] *> $null
  if ($LASTEXITCODE -ne 0) {
    if (-not $pair[1]) { throw "Value for secret $($pair[0]) is empty (check .env)" }
    $tmp = New-TemporaryFile
    [IO.File]::WriteAllText($tmp.FullName, $pair[1])
    docker secret create $pair[0] $tmp.FullName | Out-Null
    Remove-Item $tmp.FullName -Force
    Write-Host "Created secret $($pair[0])"
  }
}

if (-not $env:IMAGE_TAG) { $env:IMAGE_TAG = 'local' }
$env:DEPLOYED_AT = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
docker stack deploy -c swarm/docker-stack.yml --detach=false taskmgr
docker stack services taskmgr
