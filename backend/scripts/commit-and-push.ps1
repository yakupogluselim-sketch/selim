Param(
    [string]$Branch = "feature/subscriptions-billing",
    [string]$Message = "feat(subscriptions): add billing models, routes, webhook, enforcement middleware and tests",
    [switch]$DryRun
)

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "git not found. Install Git (https://git-scm.com/) and re-run this script." -ForegroundColor Red
    exit 1
}

$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $repoRoot

Write-Host "Repository root: $repoRoot"

Write-Host "Running: git status --porcelain"
& git status --porcelain

if ($DryRun) {
    Write-Host "Dry run mode. The following commands would be executed:"
    Write-Host "git checkout -b $Branch"
    Write-Host "git add ."
    Write-Host "git commit -m '$Message'"
    Write-Host "git push -u origin $Branch"
    exit 0
}

# If branch exists locally, switch to it; otherwise create it
& git rev-parse --verify $Branch > $null 2>&1
if ($LASTEXITCODE -eq 0) {
    Write-Host "Branch $Branch already exists locally - checking it out."
    & git checkout $Branch
} else {
    Write-Host "Creating and checking out branch $Branch"
    & git checkout -b $Branch
}

Write-Host "Staging changes..."
& git add .

Write-Host "Committing..."
$commitResult = & git commit -m "$Message" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "Commit returned non-zero exit code. Output:" -ForegroundColor Yellow
    Write-Host $commitResult
    Write-Host "If there are no changes to commit, that's okay; we'll still attempt to push the branch."
}

Write-Host "Pushing to origin/$Branch"
& git push -u origin $Branch

if ($LASTEXITCODE -eq 0) {
    Write-Host "Push complete. Branch $Branch is on origin." -ForegroundColor Green
} else {
    Write-Host "Push failed. Inspect the git output above for details." -ForegroundColor Red
}
