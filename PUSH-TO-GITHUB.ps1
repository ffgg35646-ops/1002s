$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$repo = 'https://github.com/ffgg35646-ops/1002.git'

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw 'Git for Windows is required. Install it from https://git-scm.com/download/win, then run this script again.'
}

# Prefer Git Credential Manager (normally bundled with Git for Windows).
# If GitHub CLI is already installed, let it configure Git authentication.
$credentialHelper = (& git config --get credential.helper 2>$null)
if (-not $credentialHelper -and (Get-Command gh -ErrorAction SilentlyContinue)) {
  & gh auth setup-git
  if ($LASTEXITCODE -ne 0) { throw 'GitHub CLI could not configure Git authentication.' }
  $credentialHelper = (& git config --get credential.helper 2>$null)
}
if (-not $credentialHelper) {
  Write-Host 'Git authentication is not configured.' -ForegroundColor Yellow
  Write-Host 'Install Git for Windows with Git Credential Manager enabled, then run this file again.'
  throw 'Missing Git Credential Manager.'
}

if (-not (Test-Path -LiteralPath '.git')) {
  & git init
  if ($LASTEXITCODE -ne 0) { throw 'git init failed.' }
  & git checkout -b main
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the main branch.' }
}

$currentBranch = (& git branch --show-current).Trim()
if ($currentBranch -ne 'main') {
  & git branch -M main
  if ($LASTEXITCODE -ne 0) { throw 'Could not rename the current branch to main.' }
}

$remotes = @(& git remote)
if ($remotes -notcontains 'origin') {
  & git remote add origin $repo
} else {
  & git remote set-url origin $repo
}
if ($LASTEXITCODE -ne 0) { throw 'Could not configure the GitHub remote.' }

$userName = (& git config user.name 2>$null)
if (-not $userName) {
  $userName = Read-Host 'Enter the name to show on the Git commit'
  if ([string]::IsNullOrWhiteSpace($userName)) { throw 'Git commit name is required.' }
  & git config user.name $userName
}
$userEmail = (& git config user.email 2>$null)
if (-not $userEmail) {
  $userEmail = Read-Host 'Enter the email to show on the Git commit'
  if ([string]::IsNullOrWhiteSpace($userEmail)) { throw 'Git commit email is required.' }
  & git config user.email $userEmail
}

& git add --all
if ($LASTEXITCODE -ne 0) { throw 'git add failed.' }

$changes = & git status --porcelain
if ($changes) {
  & git commit -m 'Recover Sufra POS and prepare Windows 7 compatibility build'
  if ($LASTEXITCODE -ne 0) { throw 'git commit failed.' }
} else {
  Write-Host 'No new local changes to commit.'
}

Write-Host 'Pushing the complete project to ffgg35646-ops/1002 (main)...' -ForegroundColor Cyan
& git push --set-upstream origin main
if ($LASTEXITCODE -ne 0) {
  throw 'Push failed. Complete the GitHub sign-in window if one appeared, then run PUSH-TO-GITHUB.cmd again. The remote repository was not overwritten.'
}

Write-Host 'Upload completed. GitHub Actions will start the Windows installer build.' -ForegroundColor Green
Write-Host 'Open https://github.com/ffgg35646-ops/1002/actions to download the installer when the build succeeds.'
