# Baza: tabele do kolone

Dopuna tačke 4 iz [plan.md](plan.md). Napisano 3.12.2026, nakon pregleda podataka koje prototip čuva.

## Osnovna pravila

- **Vrijeme:** sva vremena su u UTC (`timestamptz`). Dan, sedmica i mjesec se računaju u zoni `Europe/Sarajevo`.
- **Sati se čuvaju u minutama**, kao cijeli brojevi: 150 h = 9000 min, 7,5 h = 450 min. Tako nema grešaka zaokruživanja.
- **Dani odmora** se čuvaju s jednom decimalom, zbog pola dana.
- **Ništa se ne briše** osim vlastitih unosa vremena, a i to ostaje zapisano u historiji.
- **Gdje baza može sama čuvati pravilo, čuva ga:** ograničenja (constraints) i indeksi, ne samo kod.
- **Dodaci za PostgreSQL:** `pg_trgm` za pretragu i `btree_gist` za zabranu preklapanja. Oba postoje na Azureu.

## Tabele

### `users`: osobe (već postoji)

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | uuid | |
| `email` | text 254 | jedinstven, malim slovima |
| `display_name` | text 120 | |
| `role` | Employee / Admin | |
| `is_active` | bool | deaktiviran ne može ući, a podaci ostaju |
| `entra_object_id` | uuid, prazno | Microsoft ID, popunjava se u fazi 7 |
| `employed_from`, `employed_to` | date | od kada se računa, i do kada ako je otišao |
| `language` | bs / en | |
| `vacation_days_per_year` | broj, prazno | **novo:** broj dana po osobi. Prazno znači da važi broj iz postavki (25) |
| `created_at` | timestamptz | |

### `settings`: postavke s datumom važenja

| Kolona | Tip | Napomena |
|---|---|---|
| `valid_from` | date, prvi u mjesecu | jedinstven |
| `monthly_minutes` | int | 9000 (150 h) |
| `daily_minutes` | int | 450 (7,5 h) |
| `vacation_days_per_year` | broj | 25 |
| `created_by`, `created_at` | | |

- Izmjena postavki pravi novi red od sljedećeg mjeseca. Stari mjeseci se ne mijenjaju.
- **Prvi red je i dan puštanja u rad:** dani prije njega se ne obračunavaju.

### `tasks`: zadaci i nalozi

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | bigint | |
| `parent_id` | bigint, prazno | prazno = glavni zadatak (Acme GmbH, Internals …) |
| `name` | text 300 | najduži naziv iz Timra ima 183 znaka |
| `number` | text 20, prazno | broj naloga ili aktivnosti; jedan sadrži i slova |
| `number_path` | text | 100-12345-111 |
| `search_text` | text | broj i nazivi cijele putanje, malim slovima, bez kvačica (č → c) |
| `is_bookable` | bool | može li se na njega bilježiti vrijeme |
| `is_active` | bool | ugašen se ne nudi, a stari unosi ostaju |
| `timr_id` | bigint, prazno | jedinstven, za kasniji uvoz iz Timra |
| `needs_review` | bool | **novo:** broj koji je zaposleni sam upisao, admin ga provjeri |
| `created_by`, `created_at` | | |

- Broj je jedinstven unutar istog nadređenog zadatka. Provjereno na svih 100.000 stavki: nema duplikata.
- Indeksi:
  - trigram na `search_text`, za pretragu riječima,
  - indeks na `number_path`, za pretragu po broju,
  - indeks na `parent_id`.
- Zadatak se nikad ne briše, samo gasi, jer na njega pokazuju unosi.

### `time_entries`: rad i pauze

**Promjena u odnosu na plan:** pauze su u istoj tabeli kao rad, a ne u posebnoj tabeli `breaks`.

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | uuid | |
| `user_id` | uuid | |
| `kind` | Work / Break | pauza se ne plaća i ne broji |
| `task_id` | bigint, prazno | pauza koja traje pamti zadatak, da se poslije pauze nastavi isti |
| `note` | text 500 | |
| `started_at` | timestamptz | |
| `ended_at` | timestamptz, prazno | prazno = tajmer ili pauza traje |
| `created_at`, `updated_at` | | |

Baza sama čuva ova pravila:

- Kraj je poslije početka.
- Završen rad mora imati zadatak.
- **Jedna stvar traje u isto vrijeme po osobi:** tajmer ili pauza, nikad oboje.
- **Ništa se ne preklapa po osobi:** ni rad s radom, ni rad s pauzom. Zbog toga su pauze u istoj tabeli.

U kodu se provjerava:

- nema budućih unosa,
- najmanje 1 minuta,
- nema izmjena u zaključanom mjesecu.

Rad preko ponoći ostaje jedan unos, a sati se dijele po danima pri računanju.

### `absences`: odmor, bolovanje, odsustva

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | uuid | |
| `user_id` | uuid | |
| `type` | Vacation / Sick / PaidLeave / UnpaidLeave | |
| `from_date`, `to_date` | date | vikendi unutar perioda se ne broje |
| `half_day` | bool | samo odmor, samo jedan dan |
| `note` | text 500 | |
| `status` | vidi ispod | |
| `requested_by`, `requested_at` | | **novo:** admin može upisati npr. bolovanje umjesto radnika |
| `decided_by`, `decided_at`, `decision_note` | | |

Statusi:

| Status | Kako nastaje |
|---|---|
| Requested | novi zahtjev |
| Approved | admin odobrio |
| Declined | admin odbio |
| Withdrawn | zaposleni sam povukao zahtjev koji je čekao |
| CancelRequested | **novo:** zaposleni traži otkazivanje odobrenog |
| Cancelled | admin potvrdio otkazivanje |

- Baza ne dozvoljava dva aktivna odsustva (Requested, Approved, CancelRequested) iste osobe na isti dan.
- Ništa se ne briše.

### `balance_entries`: knjiga stanja (račun sati i dana)

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | bigint | |
| `user_id` | uuid | |
| `kind` | vidi ispod | |
| `effective_date` | date | za koji dan ili mjesec važi |
| `minutes` | int | promjena računa sati |
| `days` | broj | promjena računa dana |
| `month_closing_id` | prazno | veza na zaključan mjesec |
| `reverses_id` | prazno | koju stavku poništava |
| `note`, `created_by`, `created_at` | | |

Vrste stavki:

| Vrsta | Šta je |
|---|---|
| Opening | početno stanje, unosi admin |
| YearlyAllowance | 25 dana (ili broj osobe), svakog 1. januara |
| MonthClosing | rezultat zaključanog mjeseca |
| Correction | ispravka admina, uz razlog |
| Reversal | poništenje kod otključavanja |

- **Stanje = zbir stavki.**
- **Stanje mijenja samo jedno mjesto, zaključavanje mjeseca**, pa se ništa ne može skinuti dvaput. Dani odmora i slobodni dani skidaju se tada. Do tada se odobren odmor vidi kao „planirano“.
- Jedan YearlyAllowance po osobi i godini.

### `month_closings`: zaključani mjeseci

| Kolona | Tip | Napomena |
|---|---|---|
| `id` | uuid | |
| `user_id`, `month` | | `month` je prvi dan mjeseca |
| `norm_minutes` | int | srazmjerno, ako je osoba počela ili otišla usred mjeseca |
| `worked_minutes` | int | |
| `credited_minutes` | int | bolovanje i plaćeno odsustvo, 450 po danu |
| `result_minutes` | int | odrađeno + priznato − norma |
| `vacation_days`, `days_off`, `sick_days`, `paid_leave_days`, `unpaid_days` | broj | `days_off` = radni dani bez unosa i bez odsustva |
| `status` | Closed / Reopened | |
| `closed_by`, `closed_at` | | |
| `reopened_by`, `reopened_at`, `reopen_reason` | | |

- Jedan zaključan red po osobi i mjesecu.
- Zaključava se redom. Otključati se može samo zadnji zaključan mjesec.

### `check_ignores`: zanemarena upozorenja

| Kolona | Napomena |
|---|---|
| `user_id`, `check_key` | čija je provjera i koja |
| `ignored_by`, `ignored_at` | |

Upozorenja se ne čuvaju, nego se računaju iz unosa svaki put. Ovdje je samo ko je šta zanemario.

### `audit_log`: historija izmjena

| Kolona | Napomena |
|---|---|
| `id`, `at` | |
| `actor_id` | ko je napravio izmjenu |
| `subject_user_id` | čiji su podaci |
| `entity`, `entity_id`, `action` | šta je promijenjeno |
| `old`, `new` | jsonb, stanje prije i poslije |
| `reason` | obavezan kad admin mijenja tuđe |

Baza odbija izmjenu ili brisanje historije.

### `data_protection_keys`: ključevi prijave

**Novo.** .NET njima potpisuje kolačić prijave. Kad su u bazi, nova verzija aplikacije na Azureu ne odjavi sve korisnike.

## Šta nije tabela, nego se računa

- stanje sati i dana (zbir knjige),
- upozorenja,
- izvještaji,
- zadnje korišteni zadaci (iz unosa),
- timski kalendar (iz odsustava, kolege vide samo „odsutan“),
- pregled sedmice.

## Novi radnik usred godine

Dogovoreno 3.12.2026: zasad nema posebnog pravila. Kad admin doda osobu, sam upiše početno stanje dana. Godišnji broj dana se automatski dodaje tek od sljedećeg 1. januara.
