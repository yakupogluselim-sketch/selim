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

function Assert-Ok($resp, [string]$msg) {
  if (-not $resp) { throw "$msg (response null)" }
  if ($resp.ok -ne $true) {
    $dump = ($resp | ConvertTo-Json -Depth 10)
    throw "$msg (ok != true). Response: $dump"
  }
}

function Read-HttpBodySafe($resp) {
  try {
    if (-not $resp) { return "" }
    $stream = $resp.GetResponseStream()
    if (-not $stream) { return "" }
    $reader = New-Object System.IO.StreamReader($stream)
    return $reader.ReadToEnd()
  } catch {
    return ""
  }
}

function Expect-HttpStatus([scriptblock]$action, [int]$expectedStatus, [string]$label) {
  try {
    & $action | Out-Null
    throw ("{0}: expected HTTP {1} but request succeeded" -f $label, $expectedStatus)
  } catch {
    $resp = $_.Exception.Response
    if (-not $resp) {
      throw ("{0}: no HTTP response. Error: {1}" -f $label, $_.Exception.Message)
    }

    $status = [int]$resp.StatusCode
    if ($status -ne $expectedStatus) {
      $body = Read-HttpBodySafe $resp
      throw ("{0}: expected HTTP {1} but got {2}. Body: {3}" -f $label, $expectedStatus, $status, $body)
    }

    Write-Host ("OK {0} (got expected HTTP {1})" -f $label, $expectedStatus)
  }
}

# ---- Load env (optional) ----
$envMap = @{}
foreach ($p in @(".env.local", ".env", ".env.development", ".env.test")) {
  $full = Join-Path (Get-Location) $p
  $m = Load-EnvFile $full
  foreach ($k in $m.Keys) { $envMap[$k] = $m[$k] }
}

# BaseUrl
$BaseUrl = $env:BASE_URL
if (-not $BaseUrl) { $BaseUrl = $envMap["BASE_URL"] }
if (-not $BaseUrl) { $BaseUrl = "http://localhost:3001" }

Write-Host "OK BaseUrl = $BaseUrl"

# /health
$health = Invoke-RestMethod -Method Get -Uri "$BaseUrl/health"
if (-not $health.ok) { throw "/health failed" }
Write-Host "OK /health"

# /db-ping
$db = Invoke-RestMethod -Method Get -Uri "$BaseUrl/db-ping"
if (-not $db.ok) { throw "/db-ping failed" }
Write-Host "OK /db-ping"

# ---- Auto register owner ----
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$rand = Get-Random -Minimum 1000 -Maximum 9999

$tenantName = "SmokeTenant-$ts-$rand"
$ownerEmail = "owner+$ts-$rand@local.test"
$ownerPass  = "Owner123!$rand"

$registerBody = @{
  tenantName = $tenantName
  email      = $ownerEmail
  password   = $ownerPass
  name       = "Smoke Owner"
} | ConvertTo-Json

$reg = Invoke-RestMethod -Method Post -Uri "$BaseUrl/auth/register" -Body $registerBody -ContentType "application/json"
Assert-Ok $reg "/auth/register failed"

if (-not $reg.token) { throw "register token missing" }
if (-not $reg.data -or -not $reg.data.tenantId) { throw "register tenantId missing" }

$token    = $reg.token
$tenantId = $reg.data.tenantId

Write-Host "OK /auth/register (tenantId=$tenantId)"
Write-Host ("INFO OWNER creds -> email={0} password={1}" -f $ownerEmail, $ownerPass)

$headers = @{
  Authorization = "Bearer $token"
  "X-Tenant-Id" = $tenantId
}

# /me
$me = Invoke-RestMethod -Method Get -Uri "$BaseUrl/me" -Headers $headers
Assert-Ok $me "/me failed"
Write-Host "OK /me"

# /whoami
$whoami = Invoke-RestMethod -Method Get -Uri "$BaseUrl/whoami" -Headers $headers
Assert-Ok $whoami "/whoami failed"
Write-Host "OK /whoami (role=$($whoami.role))"

# ---- Marketplace settings ----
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
} | ConvertTo-Json -Depth 10

$msPut = Invoke-RestMethod -Method Put -Uri "$BaseUrl/marketplace-settings/TRENDYOL" -Headers $headers -Body $msBody -ContentType "application/json"
Assert-Ok $msPut "PUT /marketplace-settings/TRENDYOL failed"
Write-Host "OK PUT /marketplace-settings/TRENDYOL"

$msGet = Invoke-RestMethod -Method Get -Uri "$BaseUrl/marketplace-settings/TRENDYOL" -Headers $headers
Assert-Ok $msGet "GET /marketplace-settings/TRENDYOL failed"
Write-Host "OK GET /marketplace-settings/TRENDYOL"

# ---- Products (OWNER) ----
$products = Invoke-RestMethod -Method Get -Uri "$BaseUrl/products" -Headers $headers
Assert-Ok $products "GET /products failed"
Write-Host ("OK GET /products (count={0})" -f $products.data.Count)

$newProductBody = @{
  name = "Smoke Test Product " + (Get-Date).ToString("yyyyMMdd-HHmmss")
  sku  = "SMOKE-" + (Get-Random)
} | ConvertTo-Json

$createdProduct = Invoke-RestMethod -Method Post -Uri "$BaseUrl/products" -Headers $headers -Body $newProductBody -ContentType "application/json"
if ($createdProduct.ok -ne $true) {
  $dump = ($createdProduct | ConvertTo-Json -Depth 10)
  throw "POST /products failed. Response: $dump"
}

$productId = $null
if ($createdProduct.data -and $createdProduct.data.id) { $productId = $createdProduct.data.id }
elseif ($createdProduct.item -and $createdProduct.item.id) { $productId = $createdProduct.item.id }

if (-not $productId) {
  $dump = ($createdProduct | ConvertTo-Json -Depth 10)
  throw "POST /products ok but productId missing. Response: $dump"
}
Write-Host "OK POST /products (productId=$productId)"

# ---- Costs (OWNER) ----
$newCostBody = @{
  productId = $productId
  amount    = 10.5
  currency  = "TRY"
} | ConvertTo-Json

$createdCost = Invoke-RestMethod -Method Post -Uri "$BaseUrl/costs" -Headers $headers -Body $newCostBody -ContentType "application/json"
Assert-Ok $createdCost "POST /costs failed"

$costId = $null
if ($createdCost.data -and $createdCost.data.id) { $costId = $createdCost.data.id }
elseif ($createdCost.item -and $createdCost.item.id) { $costId = $createdCost.item.id }

if (-not $costId) {
  $dump = ($createdCost | ConvertTo-Json -Depth 10)
  throw "POST /costs ok but costId missing. Response: $dump"
}
Write-Host "OK POST /costs (costId=$costId)"

$costs = Invoke-RestMethod -Method Get -Uri "$BaseUrl/costs?productId=$productId" -Headers $headers
Assert-Ok $costs "GET /costs failed"
Write-Host ("OK GET /costs (count={0})" -f $costs.data.Count)

# ---- Invite MEMBER ----
$memberEmail = "member+$ts-$rand@local.test"
$memberPass  = "Member123!9999"

$inviteBody = @{
  email    = $memberEmail
  name     = "Member Smoke"
  role     = "MEMBER"
  password = $memberPass
} | ConvertTo-Json

$inv = Invoke-RestMethod -Method Post -Uri "$BaseUrl/memberships/invite" -Headers $headers -Body $inviteBody -ContentType "application/json"
Assert-Ok $inv "POST /memberships/invite failed"
Write-Host ("OK POST /memberships/invite (email={0})" -f $inv.data.email)
Write-Host ("INFO MEMBER creds -> email={0} password={1}" -f $memberEmail, $memberPass)

# ---- MEMBER login ----
$memberLoginBody = @{
  email    = $memberEmail
  password = $memberPass
} | ConvertTo-Json

$memberLogin = Invoke-RestMethod -Method Post -Uri "$BaseUrl/auth/login" -Body $memberLoginBody -ContentType "application/json"
Assert-Ok $memberLogin "MEMBER /auth/login failed"

$memberToken = $memberLogin.token
if (-not $memberToken) { throw "MEMBER token missing" }

$memberHeaders = @{
  Authorization = "Bearer $memberToken"
  "X-Tenant-Id" = $tenantId
}

$mw = Invoke-RestMethod -Method Get -Uri "$BaseUrl/whoami" -Headers $memberHeaders
Assert-Ok $mw "MEMBER /whoami failed"
Write-Host ("OK MEMBER /whoami (role={0})" -f $mw.role)

# ✅ MEMBER can read marketplace settings
$msGetMember = Invoke-RestMethod -Method Get -Uri "$BaseUrl/marketplace-settings/TRENDYOL" -Headers $memberHeaders
Assert-Ok $msGetMember "MEMBER GET /marketplace-settings/TRENDYOL failed"
Write-Host "OK MEMBER GET /marketplace-settings/TRENDYOL"

# ✅ /bootstrap (UI init)
$boot = Invoke-RestMethod -Method Get -Uri "$BaseUrl/bootstrap?marketplace=TRENDYOL&limit=10&offset=0&includeLatestCost=1" -Headers $memberHeaders
Assert-Ok $boot "MEMBER GET /bootstrap failed"
Write-Host ("OK MEMBER GET /bootstrap (products={0})" -f $boot.data.products.items.Count)

# MEMBER should be forbidden on writes (403)
Expect-HttpStatus {
  Invoke-RestMethod -Method Put -Uri "$BaseUrl/marketplace-settings/TRENDYOL" -Headers $memberHeaders -Body $msBody -ContentType "application/json"
} 403 "MEMBER PUT /marketplace-settings/TRENDYOL"

Expect-HttpStatus {
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/products" -Headers $memberHeaders -Body $newProductBody -ContentType "application/json"
} 403 "MEMBER POST /products"

Expect-HttpStatus {
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/costs" -Headers $memberHeaders -Body $newCostBody -ContentType "application/json"
} 403 "MEMBER POST /costs"

# MEMBER can read products
$mp = Invoke-RestMethod -Method Get -Uri "$BaseUrl/products" -Headers $memberHeaders
Assert-Ok $mp "MEMBER GET /products failed"
Write-Host ("OK MEMBER GET /products (count={0})" -f $mp.data.Count)

# /calc (single item)
$calcBody = @{
  marketplace  = "TRENDYOL"
  productId    = $productId
  salePrice    = "199.99"
  saleCurrency = "TRY"
  fxSaleToTRY  = "1"
  quantity     = 1
} | ConvertTo-Json -Depth 10

$calc = Invoke-RestMethod -Method Post -Uri "$BaseUrl/calc" -Headers $memberHeaders -Body $calcBody -ContentType "application/json"
Assert-Ok $calc "MEMBER POST /calc failed"
Write-Host ("OK MEMBER POST /calc (profitTRY={0})" -f $calc.data.breakdown.profitTRY)

# /calc/cart
$cartBody = @{
  marketplace = "TRENDYOL"
  items = @(
    @{
      productId    = $productId
      salePrice    = "199.99"
      saleCurrency = "TRY"
      quantity     = 1
    }
  )
} | ConvertTo-Json -Depth 10

$cart = Invoke-RestMethod -Method Post -Uri "$BaseUrl/calc/cart" -Headers $memberHeaders -Body $cartBody -ContentType "application/json"
Assert-Ok $cart "MEMBER POST /calc/cart failed"
Write-Host ("OK MEMBER POST /calc/cart (totalProfitTRY={0})" -f $cart.data.totals.profitTRY)

Write-Host "OK SMOKE TEST DONE - all good"
