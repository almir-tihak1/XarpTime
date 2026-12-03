<#
.SYNOPSIS
    Brings a backup from backup.ps1 back into a database, and counts the rows of every table.

.DESCRIPTION
    By default the backup goes into a new database next to the real one (xarptime_restore), so it can be checked
    before anything is replaced. Restoring over the database the app uses needs -Replace, and the app should be
    stopped first.

.EXAMPLE
    ./scripts/restore.ps1 -File backups/xarptime-2026-12-04-0915.dump
    Restores into xarptime_restore and lists the rows per table.

.EXAMPLE
    ./scripts/restore.ps1 -File backups/xarptime-2026-12-04-0915.dump -Database xarptime -Replace
    Replaces the database the app uses with the backup.
#>
param(
    [Parameter(Mandatory)]
    [string]$File,
    [string]$Database = 'xarptime_restore',
    [string]$User = 'xarp',
    [string]$Container = 'xarp-time-db-1',
    # Allows replacing a database that already exists.
    [switch]$Replace
)

$ErrorActionPreference = 'Stop'

function Invoke-Docker {
    # Docker and PostgreSQL write notices to stderr; only the exit code says whether it worked.
    $ErrorActionPreference = 'Continue'
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $($args[0]) failed (exit code $LASTEXITCODE)." }
}

function Invoke-Sql([string]$On, [string]$Sql) {
    Invoke-Docker exec $Container psql --username $User --dbname $On --no-align --tuples-only --quiet --command $Sql
}

if ($Database -notmatch '^[a-z_][a-z0-9_]*$') { throw "Use a simple database name: lowercase letters, digits and _." }
$path = Resolve-Path $File
$exists = (Invoke-Sql postgres "select count(*) from pg_database where datname = '$Database'") -eq '1'
if ($exists -and -not $Replace) {
    throw "The database $Database already exists. Add -Replace to overwrite it, or choose another with -Database."
}

$inside = "/tmp/restore-$([guid]::NewGuid().ToString('n')).dump"
Invoke-Docker cp $path "${Container}:$inside"
try {
    if ($exists) {
        # Nobody may stay connected to a database that is replaced.
        Invoke-Sql postgres "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$Database' and pid <> pg_backend_pid()" | Out-Null
        Invoke-Docker exec $Container dropdb --username $User $Database
    }
    Invoke-Docker exec $Container createdb --username $User $Database
    Invoke-Docker exec $Container pg_restore --username $User --dbname $Database --no-owner --exit-on-error $inside
}
finally {
    Invoke-Docker exec $Container rm -f $inside
}

$counts = Invoke-Sql $Database @"
select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name
"@
Write-Host "Restored into $Database. Rows per table:" -ForegroundColor Green
$counts | ForEach-Object { $table, $rows = $_ -split ' '; [pscustomobject]@{ Table = $table; Rows = [long]$rows } }
