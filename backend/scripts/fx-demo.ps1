@'
$ErrorActionPreference = "Stop"

function Load-EnvFile([string]$path) {
  if (-not (Test-Path $path)) { return @{} }
  $map = @{}
  Get-Content $path | ForEach-Object {
    $line = $_.Trim()
    if (-not $line) { return }
    if ($line.StartsWith("#")) { return }
    if ($line -match "^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$") {
      $k = $matches[1]
      $v = $matches[2]
      if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
        $v = $v.Substring(1, $v.Length - 2)
      }
      $map[$k] = $v
    }
  }
  return $map
}

function Assert-Ok($resp, [string]$label) {
  if (-not $resp) { throw ("{0} => response null" -f $label) }
  if ($resp.ok -ne $true) {
    $dump = ($resp | ConvertTo-Json -Depth 20)
    throw ("{0} => ok != true. Response: {1}" -f $label, $dump)
  }
}

function Http-Json([string]$method, [string]$url, $headers, $bodyObj, [string]$label) {
  $params = @{ Method = $method; Uri = $url }
  if ($headers) { $params.Headers = $headers }
  if ($bodyObj -ne $null) {
    $params.ContentType = "application/json"
    $params.Body = ($bodyObj | ConvertTo-Json -Depth 20)
  }

  try {
    return Invoke-RestMethod @params
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $status = [int]$resp.StatusCode
      $body = ""
      try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
        $body = $reader.ReadToEnd()
      } catch {}
      throw ("API ERROR [{0}] {1} {2} -> HTTP {3}. Body: {4}" -f $label, $method, $url, $status, $body)
    }
    throw ("API ERROR [{0}] {1} {2} -> {3}" -f $label, $method, $url, $_.Exception.Message)
  }
}

function Expect-HttpStatus([scriptblock]$action, [int]$expected, [string]$label) {
  try {
    & $action | Out-Null
    throw ("{0}: expected HTTP {1} but request succeeded" -f $label, $expected)
  } catch {
    $resp = $_.Exception.Response
    if (-not $resp) {
      throw ("{0}: no HTTP response. Error={1}" -f $label, $_.Exception.Message)
    }
    $status = [int]$resp.StatusCode
    if ($status -ne $expected) {
      $body = ""
      try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
        $body = $reader.ReadToEnd()
      } catch {}
      throw ("{0}: expected HTTP {1} but got {2}. Body: {3}" -f $label, $expected, $status, $body)
    }
    Write-Host ("OK {0} (got expected HTTP {1})" -f $label, $expected)
  }
}

# -------------------- Config --------------------
$envMap = @{}
$envLocalPath = Join-Path (Get-Location) ".env.local"
if (Test-Path $envLocalPath) { $envMap = Load-EnvFile $envLocalPath }

$BaseUrl = $env:BASE_URL
if (-not $BaseUrl) { $BaseUrl = $envMap["BASE_URL"] }
if (-not $BaseUrl) { $BaseUrl = "http://localhost:3001" }
Write-Host ("OK BaseUrl = {0}" -f $BaseUrl)

# -------------------- Health --------------------
$health = Http-Json "GET" "$BaseUrl/health" $null $null "/health"
Assert-Ok $health "/health"
Write-Host "OK /health"

$db = Http-Json "GET" "$BaseUrl/db-ping" $null $null "/db-ping"
Assert-Ok $db "/db-ping"
Write-Host "OK /db-ping"

# -------------------- Create fresh tenant & owner --------------------
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$rand = Get-Random -Minimum 1000 -Maximum 9999

$tenantName = "E2E-$ts-$rand"
$ownerEmail = "owner+$ts-$rand@local.test"
$ownerPass  = "Owner123!$rand"

$reg = Http-Json "POST" "$BaseUrl/auth/register" $null @{
  tenantName = $tenantName
  email      = $ownerEmail
  password   = $ownerPass
  name       = "E2E Owner"
} "/auth/register"
Assert-Ok $reg "/auth/register"
if (-not $reg.token) { throw "register token missing" }
if (-not $reg.data.tenantId) { throw "register tenantId missing" }

$tenantId = $reg.data.tenantId
$ownerToken = $reg.token
Write-Host ("OK /auth/register (tenantId={0})" -f $tenantId)

$ownerHeaders = @{
  Authorization = "Bearer $ownerToken"
  "X-Tenant-Id" = $tenantId
}

$who = Http-Json "GET" "$BaseUrl/whoami" $ownerHeaders $null "/whoami(owner)"
Assert-Ok $who "/whoami(owner)"
if ($who.role -ne "OWNER") { throw ("expected role OWNER, got {0}" -f $who.role) }
Write-Host ("OK /whoami (role={0})" -f $who.role)

# -------------------- Marketplace Settings --------------------
$msBody = @{
  currency       = "TRY"
  serviceFee     = 13.18
  commissionRate = 0.18
  shippingRules  = @{
    type  = "tiered"
    tiers = @(
      @{ min = 0;   max = 149.99; fee = 41 },
      @{ min = 150; max = 299.99; fee = 79 },
      @{ min = 300; max = $null;  fee = 93 }
    )
  }
}

$msPut = Http-Json "PUT" "$BaseUrl/marketplace-settings/TRENDYOL" $ownerHeaders $msBody "PUT /marketplace-settings/TRENDYOL"
Assert-Ok $msPut "PUT /marketplace-settings/TRENDYOL"
Write-Host "OK PUT /marketplace-settings/TRENDYOL"

$msGet = Http-Json "GET" "$BaseUrl/marketplace-settings/TRENDYOL" $ownerHeaders $null "GET /marketplace-settings/TRENDYOL"
Assert-Ok $msGet "GET /marketplace-settings/TRENDYOL"
Write-Host "OK GET /marketplace-settings/TRENDYOL"

# -------------------- Products --------------------
$plist0 = Http-Json "GET" "$BaseUrl/products" $ownerHeaders $null "GET /products"
Assert-Ok $plist0 "GET /products"
Write-Host ("OK GET /products (count={0})" -f $plist0.data.Count)

$pBody = @{ name = "E2E Product $ts"; sku = "E2E-$rand" }
$pCreate = Http-Json "POST" "$BaseUrl/products" $ownerHeaders $pBody "POST /products"
Assert-Ok $pCreate "POST /products"
$productId = $pCreate.data.id
if (-not $productId) { throw "productId missing" }
Write-Host ("OK POST /products (productId={0})" -f $productId)

# -------------------- Costs --------------------
$cBody = @{ productId = $productId; amount = 10.5; currency = "TRY" }
$cCreate = Http-Json "POST" "$BaseUrl/costs" $ownerHeaders $cBody "POST /costs"
Assert-Ok $cCreate "POST /costs"
$costId = $cCreate.data.id
if (-not $costId) { throw "costId missing" }
Write-Host ("OK POST /costs (costId={0})" -f $costId)

$cList = Http-Json "GET" "$BaseUrl/costs?productId=$productId" $ownerHeaders $null "GET /costs"
Assert-Ok $cList "GET /costs"
Write-Host ("OK GET /costs (count={0})" -f $cList.data.Count)

# -------------------- FX --------------------
$fx0 = Http-Json "GET" "$BaseUrl/fx" $ownerHeaders $null "GET /fx"
Assert-Ok $fx0 "GET /fx"
Write-Host "OK GET /fx"

$fxPut = Http-Json "PUT" "$BaseUrl/fx" $ownerHeaders @{ EUR = 35.5; USD = 32.4 } "PUT /fx"
Assert-Ok $fxPut "PUT /fx"
Write-Host "OK PUT /fx"

$fx1 = Http-Json "GET" "$BaseUrl/fx" $ownerHeaders $null "GET /fx (after put)"
Assert-Ok $fx1 "GET /fx (after put)"
Write-Host "OK GET /fx (after put)"

# -------------------- Invite MEMBER --------------------
$memberEmail = "member+$ts-$rand@local.test"
$memberPass  = "Member123!9999"

$inv = Http-Json "POST" "$BaseUrl/memberships/invite" $ownerHeaders @{
  email    = $memberEmail
  name     = "E2E Member"
  role     = "MEMBER"
  password = $memberPass
} "POST /memberships/invite"
Assert-Ok $inv "POST /memberships/invite"
Write-Host ("OK POST /memberships/invite (email={0})" -f $memberEmail)

$mlog = Http-Json "POST" "$BaseUrl/auth/login" $null @{
  email    = $memberEmail
  password = $memberPass
} "MEMBER /auth/login"
Assert-Ok $mlog "MEMBER /auth/login"
if (-not $mlog.token) { throw "MEMBER token missing" }

$memberHeaders = @{
  Authorization = "Bearer $($mlog.token)"
  "X-Tenant-Id" = $tenantId
}

$mw = Http-Json "GET" "$BaseUrl/whoami" $memberHeaders $null "MEMBER /whoami"
Assert-Ok $mw "MEMBER /whoami"
if ($mw.role -ne "MEMBER") { throw ("expected role MEMBER, got {0}" -f $mw.role) }
Write-Host "OK MEMBER /whoami (role=MEMBER)"

# MEMBER forbidden on writes (must be 403)
Expect-HttpStatus { Invoke-RestMethod -Method Put  -Uri "$BaseUrl/marketplace-settings/TRENDYOL" -Headers $memberHeaders -ContentType "application/json" -Body ($msBody | ConvertTo-Json -Depth 20) } 403 "MEMBER PUT /marketplace-settings/TRENDYOL"
Expect-HttpStatus { Invoke-RestMethod -Method Post -Uri "$BaseUrl/products" -Headers $memberHeaders -ContentType "application/json" -Body ($pBody  | ConvertTo-Json -Depth 20) } 403 "MEMBER POST /products"
Expect-HttpStatus { Invoke-RestMethod -Method Post -Uri "$BaseUrl/costs"    -Headers $memberHeaders -ContentType "application/json" -Body ($cBody  | ConvertTo-Json -Depth 20) } 403 "MEMBER POST /costs"
Expect-HttpStatus { Invoke-RestMethod -Method Put  -Uri "$BaseUrl/fx"       -Headers $memberHeaders -ContentType "application/json" -Body (@{EUR=40;USD=40} | ConvertTo-Json) } 403 "MEMBER PUT /fx"

# MEMBER can read products
$mp = Http-Json "GET" "$BaseUrl/products" $memberHeaders $null "MEMBER GET /products"
Assert-Ok $mp "MEMBER GET /products"
Write-Host ("OK MEMBER GET /products (count={0})" -f $mp.data.Count)

# MEMBER calc
$calcBody = @{
  marketplace  = "TRENDYOL"
  productId    = $productId
  salePrice    = "199.99"
  saleCurrency = "TRY"
  fxSaleToTRY  = "1"
  quantity     = 1
}

$calc = Http-Json "POST" "$BaseUrl/calc" $memberHeaders $calcBody "MEMBER POST /calc"
Assert-Ok $calc "MEMBER POST /calc"
Write-Host ("OK MEMBER POST /calc (profitTRY={0})" -f $calc.data.breakdown.profitTRY)

Write-Host ""
Write-Host "✅ E2E TEST TAMAM — Her şey çalışıyor."
Write-Host ("TenantId={0}" -f $tenantId)
Write-Host ("Owner={0} / {1}" -f $ownerEmail, $ownerPass)
Write-Host ("Member={0} / {1}" -f $memberEmail, $memberPass)
Write-Host ("ProductId={0} CostId={1}" -f $productId, $costId)
'@ | Set-Content -LiteralPath .\scripts\e2e-test.ps1 -Encoding UTF8
