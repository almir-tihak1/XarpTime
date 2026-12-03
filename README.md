# Xarp Tec Time

Interni alat za radno vrijeme, odmor i prekovremene. Backend je .NET 10, frontend React, baza PostgreSQL.

## Šta treba

.NET SDK 10, Node 24, Docker Desktop.

## Pokretanje

Iz glavnog foldera, svaka naredba u svom terminalu:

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

Otvori http://localhost:5180 i izaberi **Dev Admin** ili **Dev Zaposleni**. Baza se sama napravi pri prvom pokretanju.

## Testovi

| Šta | Naredba |
|---|---|
| Backend (treba Docker) | `dotnet test backend/XarpTime.slnx` |
| Frontend | `npm --prefix frontend test` |
| Glavni tokovi u browseru (treba Edge i baza) | `cd frontend` pa `npx playwright test` |

## Česti poslovi

- **Promjena u bazi:** iz foldera `backend`: `dotnet ef migrations add Ime --project src/XarpTime.Api -o Data/Migrations`
- **Promjena u API-ju:** dok API radi: `npm --prefix frontend run api:types`
- **Nova poruka u aplikaciji:** dodaj je u `frontend/src/i18n/en.ts` i `bs.ts`. Ako zaboraviš jedan jezik, build ne prolazi.

## Gdje je šta

| Folder | Sadržaj |
|---|---|
| `backend/src/XarpTime.Core` | pravila i proračuni, bez baze |
| `backend/src/XarpTime.Api` | API, prijava, baza |
| `frontend/src` | React aplikacija |
| `docs/plan.md` | dogovorena pravila i plan po fazama |

**Prototip** (stara aplikacija, uzor za izgled i pravila) je u posebnom folderu `Desktop\Xarp Tec Time 1` i ostaje netaknut. Njegov `tasks.js` sadrži stvarne naloge i nikad ne ide u git. Sačuvaj kopiju.

Prijava bez lozinke postoji samo u razvoju. Prije objave je mijenja Microsoft prijava (faza 7).
