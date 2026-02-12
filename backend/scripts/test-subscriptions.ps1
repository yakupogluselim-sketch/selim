$base = "http://localhost:3001"


# Register a fresh tenant + user for the test
$ts = (Get-Date).ToString("yyyyMMddHHmmss")
$email = "owner+$ts@local.test"
$password = "Owner123!$ts"
$reg = @{ tenantName = "TestTenant-$ts"; email = $email; password = $password } | ConvertTo-Json
Write-Host "Registering test user: $email"
$r = Invoke-RestMethod -Method Post -Uri "$base/auth/register" -Body $reg -ContentType "application/json" -ErrorAction Stop
$token = $r.token
$tenantId = $r.data.tenantId

$headers = @{
  Authorization = "Bearer $token"
  "X-Tenant-Id" = $tenantId
}

Write-Host "Fetching plans..."
$plans = Invoke-RestMethod -Method Get -Uri "$base/subscriptions/plans" -Headers $headers -ErrorAction Stop
Write-Host ($plans | ConvertTo-Json -Depth 5)

$planId = $plans.data[0].id
if (-not $planId) { Write-Host "No planId found"; exit 1 }

Write-Host "Creating checkout (stub)..."
$body = @{ planId = $planId } | ConvertTo-Json
$checkout = Invoke-RestMethod -Method Post -Uri "$base/subscriptions/checkout" -Headers $headers -Body $body -ContentType "application/json" -ErrorAction Stop
Write-Host ($checkout | ConvertTo-Json -Depth 5)

Write-Host "Getting tenant subscription..."
$sub = Invoke-RestMethod -Method Get -Uri "$base/subscriptions" -Headers $headers -ErrorAction Stop
Write-Host ($sub | ConvertTo-Json -Depth 5)

Write-Host "Cancelling subscription (if exists)..."
Try {
  $cancel = Invoke-RestMethod -Method Post -Uri "$base/subscriptions/cancel" -Headers $headers -ErrorAction Stop
  Write-Host ($cancel | ConvertTo-Json -Depth 5)
} Catch {
  Write-Host "Cancel failed (maybe no subscription) - continuing"
}

Write-Host "Subscription test completed."
