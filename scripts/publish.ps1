<#
.SYNOPSIS
    Builds the app as it runs on Azure: the .NET app with the built React app in its wwwroot, in one folder.

.EXAMPLE
    ./scripts/publish.ps1
    Builds into artifacts/app. Run it with: dotnet artifacts/app/XarpTime.Api.dll

.NOTES
    GitHub Actions does the same steps in .github/workflows/deploy.yml before it sends the folder to Azure.
#>
param(
    [string]$Output = (Join-Path $PSScriptRoot '..\artifacts\app'),
    # Installs the frontend packages afresh even when they are there. Stop the Vite dev server first:
    # Windows does not let npm replace files that a running server holds.
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

function Invoke-Step([string]$What, [scriptblock]$Step) {
    Write-Host "== $What" -ForegroundColor Cyan
    # Tools write warnings to stderr; only the exit code says whether a step failed.
    $ErrorActionPreference = 'Continue'
    & $Step
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

Push-Location (Join-Path $root 'frontend')
try {
    if ($Install -or -not (Test-Path 'node_modules')) {
        Invoke-Step 'Installing the frontend packages' { npm ci --no-audit --no-fund }
    }
    Invoke-Step 'Building the React app' { npm run build }
}
finally {
    Pop-Location
}

if (Test-Path $Output) { Remove-Item $Output -Recurse -Force }
Invoke-Step 'Publishing the .NET app' {
    dotnet publish (Join-Path $root 'backend\src\XarpTime.Api') --configuration Release --output $Output --nologo
}

$web = Join-Path $Output 'wwwroot'
New-Item -ItemType Directory -Force $web | Out-Null
Copy-Item (Join-Path $root 'frontend\dist\*') $web -Recurse -Force

Write-Host "== Ready in $(Resolve-Path $Output)" -ForegroundColor Green
