<#
.SYNOPSIS
    Saves the whole database into one file, which restore.ps1 brings back.

.DESCRIPTION
    Works with the PostgreSQL in Docker (docker-compose.yml). The file is in PostgreSQL's own compressed format
    (pg_dump -Fc) and holds everyone's hours and absences: keep it as carefully as the database itself. The
    backups folder is kept out of git.

    The database on Azure is backed up by Azure itself, every day, for 35 days, and can be brought back to any
    moment in that window. See docs/azure.md, "Backups and restoring".

.EXAMPLE
    ./scripts/backup.ps1
    Writes backups/xarptime-2026-12-04-0915.dump
#>
param(
    [string]$Database = 'xarptime',
    [string]$User = 'xarp',
    [string]$Container = 'xarp-time-db-1',
    [string]$Folder = (Join-Path $PSScriptRoot '..\backups')
)

$ErrorActionPreference = 'Stop'

function Invoke-Docker {
    # Docker writes progress to stderr; only the exit code says whether it worked.
    $ErrorActionPreference = 'Continue'
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $($args[0]) failed (exit code $LASTEXITCODE)." }
}

New-Item -ItemType Directory -Force $Folder | Out-Null
$name = '{0}-{1}.dump' -f $Database, (Get-Date -Format 'yyyy-MM-dd-HHmm')
$inside = "/tmp/$name"
$file = Join-Path (Resolve-Path $Folder) $name

# pg_dump writes inside the container and docker cp copies the file out: piping it through PowerShell would
# treat the binary file as text and break it.
Invoke-Docker exec $Container pg_dump --username $User --dbname $Database --format custom --file $inside
try {
    Invoke-Docker cp "${Container}:$inside" $file
}
finally {
    Invoke-Docker exec $Container rm -f $inside
}

$size = (Get-Item $file).Length / 1MB
Write-Host ('Saved {0} ({1:0.0} MB)' -f $file, $size) -ForegroundColor Green
$file
