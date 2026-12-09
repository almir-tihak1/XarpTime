# Xarp Tec Time

Internal tool for working hours, vacation and extra hours. Backend .NET 10, frontend React, database PostgreSQL.

## What you need

.NET SDK 10, Node 24, Docker Desktop.

## Running it

From the main folder, each command in its own terminal:

```bash
docker compose up -d --wait
```

```bash
dotnet run --project backend/src/XarpTime.Api --launch-profile http
```

```bash
npm --prefix frontend install
```

```bash
npm --prefix frontend run dev
```

Open http://localhost:5180 and choose **Dev Admin** or **Dev Zaposleni**. The database is created on the first start.

## Importing the tasks from Timr

The task list comes from the prototype's `tasks.js` (the Timr export). Stop the API first, then:

```bash
dotnet run --project backend/src/XarpTime.Api --launch-profile http -- import-tasks "C:\Users\...\Xarp Tec Time 1\tasks.js"
```

It can be run again with a newer export: tasks are matched by their Timr id, renamed tasks are updated, and tasks missing from the export are switched off (never deleted). Over 100,000 tasks take under a minute.

Admins can do the same in the app: **Zadaci → Uvoz iz Timra**. On Azure that is the only way, because the database cannot be reached from outside.

## Tests

| What | Command |
|---|---|
| Backend (needs Docker) | `dotnet test backend/XarpTime.slnx` |
| Frontend | `npm --prefix frontend test` |
| Main flows in the browser (needs Edge and the database) | `cd frontend`, then `npx playwright test` |

## Building and deploying

`./scripts/publish.ps1` builds the app as it runs on Azure: the .NET app with the React app in `wwwroot`, in `artifacts/app`. Run it with `dotnet artifacts/app/XarpTime.Api.dll`.

Putting it on Azure, updating it and restoring the database: [docs/azure.md](docs/azure.md). The Azure resources are in `infra/main.bicep`; GitHub Actions runs the checks on every push (`ci.yml`) and deploys when started by hand (`deploy.yml`).

## Demo

A demo of the frontend runs on GitHub Pages at https://almir-tihak1.github.io/XarpTime/. It has no server: `frontend/src/demo` answers the API in the browser with made-up people, tasks and time, kept in the browser and made new every day. `demo-pages.yml` publishes it on every push that changes the frontend. Build it locally with `npm --prefix frontend run build:demo` (into `frontend/dist-demo`).

## Backups

| What | Command |
|---|---|
| Save the local database to `backups/` | `./scripts/backup.ps1` |
| Bring a backup back into `xarptime_restore` | `./scripts/restore.ps1 -File backups/<file>.dump` |

Backups hold everyone's data and stay out of git. On Azure the database is backed up by Azure; see [docs/azure.md](docs/azure.md).

## Common jobs

- **Database change:** from the `backend` folder: `dotnet ef migrations add Name --project src/XarpTime.Api -o Data/Migrations`
- **API change:** while the API runs: `npm --prefix frontend run api:types`
- **New text in the app:** add it to `frontend/src/i18n/en.ts` and `bs.ts`. If one language is missing, the build fails.

## Where things are

| Folder | Contents |
|---|---|
| `backend/src/XarpTime.Core` | rules and calculations, no database |
| `backend/src/XarpTime.Api` | API, sign-in, database |
| `frontend/src` | React app |
| `docs/plan.md` | agreed rules and the plan by phase |
| `docs/baza.md` | database tables |
| `docs/azure.md` | Azure: setup, deploying, backups, restoring, security |
| `infra` | Azure resources (Bicep) |
| `scripts` | build for Azure, backup, restore |

**The prototype** (the old app, the model for look and rules) is in the separate folder `Desktop\Xarp Tec Time 1` and stays untouched. Its `tasks.js` contains real orders and never goes into git. Keep a copy.

Sign-in without a password exists only in development. The published app has only Microsoft sign-in and does not start without it.
