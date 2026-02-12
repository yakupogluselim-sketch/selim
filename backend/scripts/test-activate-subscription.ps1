$base = "http://localhost:3001"

# Register
$ts = (Get-Date).ToString("yyyyMMddHHmmss")
$email = "owner+activate$ts@local.test"
$password = "Owner123!activate"
$reg = @{ tenantName = "ActivateTenant-$ts"; email = $email; password = $password } | ConvertTo-Json
Write-Host "Registering $email"
$r = Invoke-RestMethod -Method Post -Uri "$base/auth/register" -Body $reg -ContentType "application/json"
$token = $r.token
$tenantId = $r.data.tenantId

$headers = @{
  Authorization = "Bearer $token"
  "X-Tenant-Id" = $tenantId
}

Write-Host "Fetching plans"
$plans = Invoke-RestMethod -Method Get -Uri "$base/subscriptions/plans" -Headers $headers
$planId = $plans.data[0].id
Write-Host "Plan chosen: $planId"

Write-Host "Creating checkout (stub)"
$checkout = Invoke-RestMethod -Method Post -Uri "$base/subscriptions/checkout" -Headers $headers -Body (@{ planId = $planId } | ConvertTo-Json) -ContentType "application/json"
$subId = $checkout.data.subscriptionId
Write-Host "Subscription created (pending): $subId"

Write-Host "Simulating payment_succeeded webhook to activate subscription"
$payload = @{ eventType = "payment_succeeded"; data = @{ subscriptionId = $subId; paymentId = ("pay-" + [guid]::NewGuid().ToString()); amountCents = 5000; currency = "TRY" } } | ConvertTo-Json
$wh = Invoke-RestMethod -Method Post -Uri "$base/webhooks/iyzico" -Body $payload -ContentType "application/json"
Write-Host "Webhook response:"; $wh | ConvertTo-Json -Depth 5

Write-Host "Fetching subscription after webhook"
$sub = Invoke-RestMethod -Method Get -Uri "$base/subscriptions" -Headers $headers
$sub | ConvertTo-Json -Depth 5

Write-Host "Creating product (should succeed)"
$new = @{ name = "Activated Product"; sku = "SKU-ACT-$(Get-Random -Maximum 9999)" } | ConvertTo-Json
$prod = Invoke-RestMethod -Method Post -Uri "$base/products" -Headers $headers -Body $new -ContentType "application/json"
$prod | ConvertTo-Json -Depth 5

Write-Host "Creating cost for product (should succeed)"
$cost = @{ productId = $prod.data.id; amount = 123.45; currency = "TRY" } | ConvertTo-Json
$cres = Invoke-RestMethod -Method Post -Uri "$base/costs" -Headers $headers -Body $cost -ContentType "application/json"
$cres | ConvertTo-Json -Depth 5

Write-Host "Activation test completed."
