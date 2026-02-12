$base = "http://localhost:3001"

# Register tenant
$ts = (Get-Date).ToString("yyyyMMddHHmmss")
$email = "owner+enf$ts@local.test"
$password = "Owner123!enf"
$reg = @{ tenantName = "EnfTenant-$ts"; email = $email; password = $password } | ConvertTo-Json
Write-Host "Registering $email"
$r = Invoke-RestMethod -Method Post -Uri "$base/auth/register" -Body $reg -ContentType "application/json"
$token = $r.token
$tenantId = $r.data.tenantId

$headers = @{
  Authorization = "Bearer $token"
  "X-Tenant-Id" = $tenantId
}

function Try-CreateProduct {
  param($headers)
  try {
    $new = @{ name = "Enf Product"; sku = "SKU-ENF-$(Get-Random -Maximum 9999)" } | ConvertTo-Json
    $res = Invoke-RestMethod -Method Post -Uri "$base/products" -Headers $headers -Body $new -ContentType "application/json"
    Write-Host "Create product succeeded:" ($res | ConvertTo-Json -Depth 5)
    return $true
  } catch {
    Write-Host "Create product failed:" ($_.Exception.Response | ConvertTo-Json -Depth 5) -ErrorAction SilentlyContinue
    return $false
  }
}

Write-Host "Attempting to create product without activating subscription (should fail when ENFORCE_SUBSCRIPTIONS=true)"
Try-CreateProduct -headers $headers

Write-Host "Creating checkout (pending)"
$plans = Invoke-RestMethod -Method Get -Uri "$base/subscriptions/plans" -Headers $headers
$planId = $plans.data[0].id
$checkout = Invoke-RestMethod -Method Post -Uri "$base/subscriptions/checkout" -Headers $headers -Body (@{ planId = $planId } | ConvertTo-Json) -ContentType "application/json"
$subId = $checkout.data.subscriptionId

Write-Host "Attempting to create product while subscription is pending (should still fail)"
Try-CreateProduct -headers $headers

Write-Host "Simulating payment to activate subscription"
$payload = @{ eventType = "payment_succeeded"; data = @{ subscriptionId = $subId; paymentId = ("pay-" + [guid]::NewGuid().ToString()); amountCents = 5000; currency = "TRY" } } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/webhooks/iyzico" -Body $payload -ContentType "application/json"

Write-Host "Attempting to create product after activation (should succeed)"
Try-CreateProduct -headers $headers

Write-Host "Enforcement test completed."
