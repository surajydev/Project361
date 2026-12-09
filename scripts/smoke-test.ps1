<#
  End-to-end smoke test through the public reverse proxy.
  Usage:  .\scripts\smoke-test.ps1                       (default http://localhost:8080)
          .\scripts\smoke-test.ps1 -BaseUrl http://<ec2-public-ip>
  Creates one task, updates it, changes its status, deletes it, and checks
  validation, 404 handling, the UI, SPA fallback and that /metrics is blocked.
  Exits with code 1 if any check fails.
#>
param([string]$BaseUrl = 'http://localhost:8080')
$ErrorActionPreference = 'Stop'
$failures = 0

function Invoke-Api($Method, $Path, $Body) {
  $params = @{ Uri = "$BaseUrl$Path"; Method = $Method; UseBasicParsing = $true }
  if ($null -ne $Body) { $params.ContentType = 'application/json'; $params.Body = ($Body | ConvertTo-Json -Compress) }
  try {
    $r = Invoke-WebRequest @params
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { return [pscustomobject]@{ Status = 0; Json = $null; Headers = @{}; Raw = $_.Exception.Message } }
    return [pscustomobject]@{ Status = [int]$resp.StatusCode; Json = $null; Headers = @{}; Raw = '' }
  }
  $json = $null
  try { $json = $r.Content | ConvertFrom-Json } catch { $json = $null }   # HTML responses are not JSON
  return [pscustomobject]@{ Status = [int]$r.StatusCode; Json = $json; Headers = $r.Headers; Raw = $r.Content }
}

function Check($Name, [bool]$Ok, $Detail = '') {
  if ($Ok) { Write-Host "  PASS  $Name $Detail" -ForegroundColor Green }
  else { Write-Host "  FAIL  $Name $Detail" -ForegroundColor Red; $script:failures++ }
}

Write-Host "Smoke test against $BaseUrl"

$r = Invoke-Api GET '/api/health'
Check 'GET /api/health = 200 healthy' ($r.Status -eq 200 -and $r.Json.status -eq 'healthy') "(served by $($r.Headers['X-Served-By']))"

$r = Invoke-Api GET '/api/ready'
Check 'GET /api/ready = 200, database connected' ($r.Status -eq 200 -and $r.Json.checks.database -eq 'connected')

$r = Invoke-Api GET '/api/dashboard/stats'
Check 'GET /api/dashboard/stats = 200' ($r.Status -eq 200) "(total=$($r.Json.stats.total))"
$totalBefore = $r.Json.stats.total

$r = Invoke-Api POST '/api/tasks' @{ title = 'Smoke test task'; description = 'created by smoke-test.ps1'; priority = 'High'; due_date = '2030-01-15' }
Check 'POST /api/tasks = 201' ($r.Status -eq 201 -and $r.Json.task.due_date -eq '2030-01-15') "(id=$($r.Json.task.id))"
$id = $r.Json.task.id

if ($id) {
  $r = Invoke-Api GET "/api/tasks/$id"
  Check 'GET /api/tasks/:id = 200' ($r.Status -eq 200 -and $r.Json.task.title -eq 'Smoke test task')

  $r = Invoke-Api PUT "/api/tasks/$id" @{ title = 'Smoke test task (edited)' }
  Check 'PUT /api/tasks/:id updates title' ($r.Status -eq 200 -and $r.Json.task.title -eq 'Smoke test task (edited)')

  $r = Invoke-Api PATCH "/api/tasks/$id/status" @{ status = 'Completed' }
  Check 'PATCH /api/tasks/:id/status = Completed' ($r.Status -eq 200 -and $r.Json.task.status -eq 'Completed')

  $r = Invoke-Api GET '/api/tasks?search=smoke%20test&limit=5'
  Check 'GET /api/tasks?search finds it' ($r.Status -eq 200 -and $r.Json.pagination.total -ge 1)

  $r = Invoke-Api GET '/api/dashboard/stats'
  Check 'stats total increased by 1' ($r.Json.stats.total -eq ($totalBefore + 1))

  $r = Invoke-Api DELETE "/api/tasks/$id"
  Check 'DELETE /api/tasks/:id = 200' ($r.Status -eq 200)

  $r = Invoke-Api GET "/api/tasks/$id"
  Check 'deleted task now returns 404' ($r.Status -eq 404)
}

$r = Invoke-Api POST '/api/tasks' @{ title = '' }
Check 'empty title rejected with 400' ($r.Status -eq 400)

$r = Invoke-Api GET '/api/tasks/abc'
Check 'invalid id rejected with 400' ($r.Status -eq 400)

$r = Invoke-Api GET '/metrics'
Check '/metrics blocked at the public proxy (404)' ($r.Status -eq 404)

$r = Invoke-Api GET '/'
Check 'UI served at /' ($r.Status -eq 200 -and $r.Raw -match 'id="root"')

$r = Invoke-Api GET '/tasks/deep/link'
Check 'SPA fallback for unknown paths' ($r.Status -eq 200 -and $r.Raw -match 'id="root"')

if ($failures -gt 0) { Write-Host "$failures check(s) FAILED" -ForegroundColor Red; exit 1 }
Write-Host 'All smoke checks passed' -ForegroundColor Green
