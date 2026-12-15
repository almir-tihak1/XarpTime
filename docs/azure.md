# Xarp Tec Time on Azure

How the app is put on Azure, kept up to date and brought back from a backup. Everything Azure needs is in
`infra/main.bicep`; deployments run from GitHub Actions (`.github/workflows/deploy.yml`).

## What gets created

| Part | Size | About per month |
|---|---|---|
| App Service plan, Linux | B1 (1 core, 1.75 GB), always on | €12 |
| Web app | .NET 10, HTTPS only, health check on `/health` | in the plan |
| PostgreSQL flexible server 18 | B1ms (1 core, 2 GB), 32 GB storage | €16 |
| Database backups | 35 days, any moment can be restored | free up to 32 GB |
| Key Vault | the database connection and the Microsoft secret | under €1 |
| Log Analytics | requests, app log, database log, 30 days | free up to 5 GB |
| Private network and DNS zone | the database is reachable only from the app | under €1 |
| Deployment identity | lets GitHub deploy, nothing else | free |

About **€30–35 a month** in West Europe, before tax. The figures come from Azure's public price list and change;
check them in the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/) before deploying.

The database has no address on the internet. Only the app, inside the private network, can reach it. The app
reads its secrets from Key Vault with its own identity, so no password is stored in the app's settings or in git.

## Before you start

- An Azure subscription in which you are **Owner**: the deployment gives the app and GitHub their permissions.
- Someone who can register apps in the company's **Microsoft Entra ID** (usually the Microsoft 365 admin).
- The Azure CLI: `winget install Microsoft.AzureCLI`, then `az login`.
- Choose the region. West Europe (`westeurope`) and Germany West Central (`germanywestcentral`) keep the data in
  the EU. Check that the region offers PostgreSQL 18 on Burstable servers.

## Step 1: resource group

```powershell
az group create --name xarp-time --location westeurope
```

## Step 2: register the app in Entra ID

In the [Entra admin center](https://entra.microsoft.com): **App registrations → New registration**.

1. Name: `Xarp Tec Time`. Supported account types: **Accounts in this organizational directory only**.
2. Redirect URI: platform **Web**, address `https://<name>.azurewebsites.net/signin-oidc`, where `<name>` is the
   app's name from step 3 (`xarp-time` unless you change it).
3. Write down the **Application (client) ID** and the **Directory (tenant) ID** from the overview.
4. **Certificates & secrets → New client secret**, valid for 24 months. Copy the **Value** at once: it is shown
   only once. Put a reminder in the calendar a month before it expires (see "Renewing the Microsoft secret").
5. **API permissions:** the default `User.Read` is enough (sign-in asks for `openid`, `profile` and `email`).
   Choose **Grant admin consent**, so nobody is asked to agree on their first sign-in.
6. Optional, but recommended: **Enterprise applications → Xarp Tec Time → Properties → Assignment required: Yes**,
   then add the employees under **Users and groups**. Then nobody else in the company can even start a sign-in.
   The app itself also lets in only people an admin has added.

The app accepts only accounts of this one directory. Accounts of other companies and private Microsoft accounts
cannot sign in.

## Step 3: create everything on Azure

Fill in `infra/main.bicepparam`: `name` (the app's address, must be free in all of Azure), `entraClientId` from
step 2 and `firstAdminEmail`, the company e-mail of the first admin.

The two secrets are read from the shell, so they are never written into a file. In PowerShell:

```powershell
$env:XARP_ENTRA_CLIENT_SECRET = [Net.NetworkCredential]::new('', (Read-Host 'Microsoft client secret' -AsSecureString)).Password
```

```powershell
$bytes = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes); $env:XARP_DATABASE_PASSWORD = 'Xt-' + -join ($bytes | ForEach-Object { $_.ToString('x2') })
```

The second line makes a random database password. Nobody types it again, but **keep it in the company's password
manager** (`$env:XARP_DATABASE_PASSWORD` shows it): it is needed to run this step again, for example after a
restore. Then:

```powershell
az deployment group create --resource-group xarp-time --parameters infra/main.bicepparam
```

It takes 10–20 minutes, mostly for the database server. At the end it shows the outputs: `appUrl`,
`signInRedirectUri` (must be exactly the redirect URI from step 2), and the four values for GitHub. Afterwards:

```powershell
Remove-Item Env:XARP_ENTRA_CLIENT_SECRET, Env:XARP_DATABASE_PASSWORD
```

## Step 4: deploy from GitHub

In the repository on GitHub, **Settings**:

1. **Environments → New environment** `production`. Optional: **Required reviewers** with yourself, so every
   deployment waits for your click.
2. **Secrets and variables → Actions → Variables** (variables, not secrets; none of them is a password):
   `AZURE_CLIENT_ID` = `deployClientId`, `AZURE_TENANT_ID` = `tenantId`, `AZURE_SUBSCRIPTION_ID` =
   `subscriptionId`, `AZURE_WEBAPP_NAME` = `appName` from the outputs of step 3.

Then **Actions → Deploy → Run workflow**. It runs the tests, builds the React app into the .NET app, deploys it
and waits until `/health` answers. The first start creates the tables and adds the first admin.

## Step 5: first day

1. Open `appUrl` and sign in with Microsoft as the first admin. The account is linked on this first sign-in.
2. **Osobe:** add everyone with the e-mail of their Microsoft account. Each person's account is linked when they
   first sign in; after that, a changed e-mail does not matter.
3. **Zadaci → Uvoz iz Timra:** choose a fresh export from Timr (`tasks.js`). Known tasks are updated, new ones
   added, the ones gone from Timr switched off. It can be repeated with every newer export.
4. **Osobe:** opening balance of hours and days for each person. **Postavke:** check the rules.

## Updating

- Push to `main`: CI runs the tests, the frontend checks and a check of this template.
- **Actions → Deploy → Run workflow** puts the new version online. Database changes (migrations) are applied
  when the app starts. A short break of a few seconds is normal.
- Changes to `infra/main.bicep`: run step 3 again. It changes only what differs.

### Renewing the Microsoft secret

Before the client secret expires, create a new one (step 2, point 4) and run step 3 again with it, and with the
database password from the password manager. The app reads the new value within a day; to use it at once:
`az webapp restart --resource-group xarp-time --name <name>`. Then delete the old secret in Entra ID.

## Backups and restoring

### What Azure keeps

Azure backs up the database by itself: a full copy every day and every change in between, for **35 days**. The
database can be brought back to **any moment** in those 35 days, to the second. The backups stay in the same
region; they are not copied to a second region (`geoRedundantBackup` can only be switched on when the server is
created, and doubles the cost of the backups).

If the company has to keep records longer than 35 days (to check with the bookkeeper, see `plan.md`, "Kasnije"),
add long-term retention with Azure Backup. It is not part of this setup.

The database server has a delete lock (`keep-the-database`): neither the server nor the database can be deleted
until someone removes the lock on purpose.

### Restoring

A restore always creates a **new** server next to the old one; the old one stays as it is.

1. Azure portal → the PostgreSQL server → **Overview → Restore**. Choose the moment (a custom restore point, in
   your local time) and a new name, for example `xarp-time-db-restored-1210`. Leave the network as it is (the same
   private network and DNS zone). Or, with the time in UTC:

   ```powershell
   az postgres flexible-server restore --resource-group xarp-time --source-server <old server> --name <new server> --restore-time "2026-12-10T08:30:00Z"
   ```

2. It takes about 10–30 minutes.
3. Point the app at the new server: in `infra/main.bicepparam` add `param databaseServerName = '<new server>'`,
   then run step 3 again (with the database password from the password manager). It writes the new connection into
   Key Vault. Then restart the app:

   ```powershell
   az webapp restart --resource-group xarp-time --name <name>
   ```

4. Check in the app that the data is from the chosen moment: Radno vrijeme, Prekovremeni, Osobe.
5. After a few days, when everything is fine, remove the lock of the old server and delete it.

Forms that were open in a browser during the restore may answer "changed meanwhile": PostgreSQL gives the restored
rows new version numbers. Reloading the page is enough.

### Restore drill

Restoring is tried before the app goes live, and then twice a year:

1. Restore to a moment about an hour ago, as above (points 1–3).
2. Compare a few things with what you remember: last week's hours of two people, the last requests in Zahtjevi,
   the number of tasks.
3. Point the app back at the old server (remove `databaseServerName` from `main.bicepparam`, run step 3, restart),
   then delete the restored server. Do this outside working hours: while the app points at the restored server,
   new entries go there.

The same drill was done locally on 4 December 2026 with `scripts/backup.ps1` and `scripts/restore.ps1`: all
11 tables had the same number of rows (over 100,000 tasks), and the app running on the restored database gave the same
answers as on the original, apart from the row version numbers.

### On a developer's computer

```powershell
./scripts/backup.ps1
```

```powershell
./scripts/restore.ps1 -File backups/xarptime-2026-12-04-0049.dump
```

The backup goes to `backups/` (kept out of git: it holds everyone's data and the real task names). The restore goes
into a new database, `xarptime_restore`, and lists the rows per table; `-Database xarptime -Replace` replaces the
database the app uses (stop the app first).

## Troubleshooting

| What you see | What to check |
|---|---|
| The app does not start | Portal → the web app → **Log stream**, or in Log Analytics: `AppServiceConsoleLogs \| order by TimeGenerated desc` |
| Key Vault errors right after the first deployment | The app's permission to read secrets takes a few minutes to apply. Restart the app. |
| "Prijava kod Microsofta nije završena" | The redirect URI in Entra ID must be exactly `signInRedirectUri`; the client secret must not be expired; `entraTenantId` must be the company's directory. |
| "Ovaj Microsoft nalog nije dodan u aplikaciju" | Add the person under **Osobe** with exactly the e-mail of their Microsoft account. |
| "Tvoj pristup je isključen" | The person is switched off under **Osobe**. |
| "Ova e-mail adresa je već povezana s drugim Microsoft nalogom" | Another Microsoft account is already linked to this person: under **Osobe**, the person's Microsoft prijava says "Povezan". |
| Database connection errors about certificates | The app checks the database server's certificate (`SSL Mode=VerifyFull` in `main.bicep`). If Azure changed its certificates, update the app's image (a restart) or, for the time being, use `SSL Mode=Require`. |

## Security, as checked in phase 7

- **Sign-in:** only Microsoft accounts of the company's directory, and only people an admin added. Tokens never
  reach the browser; the session is an HttpOnly cookie, `__Host-` (this site only, HTTPS only), 12 hours, renewed
  while in use. Role and the active flag are read from the database on every request, so a deactivated person is
  out at once.
- **Every API address** has an explicit permission. Tests go through all of them: someone not signed in gets 401
  everywhere except the sign-in addresses and `/health`, and an employee gets 403 on every admin address.
- **Changes need the header** `X-Xarp-Time`, which other websites cannot send, against cross-site requests.
- **Browser protection on every answer:** Content-Security-Policy (only this site's scripts, styles and fonts,
  no frames), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, HSTS. The server does not say
  what it runs. Checked on all 11 pages of the built app: no blocked content.
- **After sign-in** the browser goes only to an address of this app (no open redirect).
- **Database:** no internet address, TLS with certificate check, all SQL with parameters. The keys that sign
  sessions are kept in the database; whoever could read the database could forge a session, which is one more
  reason it is reachable only from the app.
- **Packages:** no known vulnerabilities in .NET (including indirect ones) or npm on 4 December 2026; CI checks
  again on every push.
- **Secrets:** only in Key Vault. Git holds only the password of the local development database in Docker.
- **Not done:** penetration test by an outside party; Key Vault is reachable from the internet (with Microsoft
  sign-in and permissions), not only from the private network.
