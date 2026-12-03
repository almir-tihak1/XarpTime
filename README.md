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

It can be run again with a newer export: tasks are matched by their Timr id, renamed tasks are updated, and tasks missing from the export are switched off (never deleted). About 100,000 tasks take under a minute.

## Tests

| What | Command |
|---|---|
| Backend (needs Docker) | `dotnet test backend/XarpTime.slnx` |
| Frontend | `npm --prefix frontend test` |
| Main flows in the browser (needs Edge and the database) | `cd frontend`, then `npx playwright test` |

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

**The prototype** (the old app, the model for look and rules) is in the separate folder `Desktop\Xarp Tec Time 1` and stays untouched. Its `tasks.js` contains real orders and never goes into git. Keep a copy.

Sign-in without a password exists only in development. Microsoft sign-in replaces it before release (phase 7).
