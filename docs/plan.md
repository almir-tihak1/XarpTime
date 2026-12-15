# Xarp Tec Time: plan prelaska na .NET, React i PostgreSQL

Plan je odobren 1.12.2026. Radi se faza po faza, a svaku fazu pregledaš i odobriš prije sljedeće.

## Gdje je šta

| Folder na Desktopu | Šta je |
|---|---|
| `Xarp Tec Time 1` | **prototip**: `index.html` i `tasks.js`. Ostaje netaknut, kao uzor za izgled i pravila |
| `XarpTime` | **nova aplikacija**: sav novi kod, git, testovi i ovaj plan |

Kod se piše ispočetka, ne kopira se 1:1 iz prototipa.

**Ishod:** web aplikacija na Azureu u kojoj se zaposleni prijavljuju Microsoft nalogom, unose sate i odmor, a admin odobrava zahtjeve i prati račune sati.

## 1. Dogovorena pravila

**Prijava**
- Microsoft nalog firme. Ulazi samo ko je dodan u aplikaciju.
- Dvije uloge: zaposleni (samo svoje) i admin (sve). Uloge su u našoj bazi i provjerava ih backend.
- Ko ode iz firme se deaktivira, a njegovi sati ostaju.

**Sati**
- Norma je fiksnih 150 h mjesečno. Dan je 7,5 h. Radni dan je svaki od ponedjeljka do petka, bez praznika.
- Rezultat mjeseca = odrađeni sati + priznati sati (bolovanje i plaćeno odsustvo, 7,5 h po danu) − 150.
- Rezultat ide na račun sati, u plus ili minus, i prenosi se bez roka, i u novu godinu.
- Jedan aktivan tajmer, bez preklapanja i bez budućih sati. Unos preko ponoći se dijeli po danima.
- Pauza je neplaćena i unosi je zaposleni.

**Odmor**
- 25 dana godišnje kao početna vrijednost. Admin mijenja broj po osobi i unosi početno stanje. Neiskorišteno se prenosi bez roka.
- Dan odmora skida 1 dan, a 7,5 h se skida samo od sebe, jer tog dana nema odrađenih sati. **Sati se nikad ne oduzimaju drugi put.**
- **Radni dan bez unosa i bez odsustva = slobodan dan:** skida 1 dan odmora. Obračunava se tek kad mjesec završi, da zaposleni stigne dodati zaboravljen unos.
- Bolovanje, plaćeno i neplaćeno odsustvo se upisuju i ne skidaju dan odmora.
- Ko nema viška sati ili dana, ide u minus, i to se jasno vidi.

**Odobravanje**
- Sve odobrava admin. Adminov zahtjev se odobrava odmah.
- Zahtjev na čekanju zaposleni povlači sam. Otkazivanje odobrenog potvrđuje admin. Ništa se ne briše.
- Mjesec se ne zaključava: završen mjesec se broji u račun sati, a ispravka u njemu odmah mijenja račun.
- Admin smije mijenjati tuđe sate.

### Kontrolni primjeri (postaju automatski testovi)

| Primjer, 7,5 h dnevno | Sati | Dani odmora |
|---|---|---|
| Februar 2026, svih 20 dana odrađeno | 0 | 0 |
| Februar 2026, 15 dana rada + 5 dana odmora | −37,5 | −5 |
| Februar 2026, 15 dana rada + 5 dana bez unosa | −37,5 | −5 |
| Februar 2026, 15 dana rada + 5 dana bolovanja | 0 | 0 |
| Februar 2026, 15 dana rada + 5 dana neplaćenog | −37,5 | 0 |
| Juli 2026, svih 23 dana odrađeno | +22,5 | 0 |
| Početno 40 h i 25 dana, pa februar s 5 dana odmora | ostaje 2,5 | ostaje 20 |

### Pretpostavke (ispravi ako nije tako)
- Početak ili kraj rada usred mjeseca: norma se smanjuje srazmjerno radnim danima, a dani prije početka ne skidaju odmor.
- Dani prije puštanja aplikacije u rad se ne obračunavaju. Za njih vrijedi početno stanje.
- Pola dana odmora ostaje kao u prototipu (0,5 dana). Ako tog dana nema nikakvog unosa, računa se cijeli dan.

## 2. Tehnologija

| Dio | Izbor |
|---|---|
| Backend | .NET 10 LTS, ASP.NET Core, EF Core + Npgsql, NodaTime |
| Baza | PostgreSQL 18 (lokalno kroz Docker) |
| Frontend | React + TypeScript + Vite, React Router, TanStack Query, react-i18next (bs, en), CSS Modules |
| Prijava | Microsoft Entra ID (OpenID Connect) i HttpOnly kolačić. Tokeni nikad ne dolaze u browser |
| Testovi | xUnit, Testcontainers (prava PostgreSQL baza), Vitest, Playwright |
| Hosting | Azure App Service + Azure Database for PostgreSQL |

- Jedna aplikacija: .NET servira API i React s iste adrese. Za 11 ljudi nema mikroservisa.
- Bez MediatR i AutoMappera (komercijalna licenca, a ne trebaju). Za PDF kasnije MigraDoc.
- Vremena se čuvaju u UTC (`timestamptz`), a računaju u zoni `Europe/Sarajevo`.

## 3. Struktura projekta (`Desktop\XarpTime`)

```
backend/
  src/XarpTime.Core/     entiteti i proračuni, bez baze
  src/XarpTime.Api/      endpointi po temama, EF Core, prijava, migracije
  tests/                 XarpTime.Core.Tests, XarpTime.Api.Tests
frontend/                React aplikacija
docs/plan.md             ovaj plan
docker-compose.yml       PostgreSQL za razvoj
```

`tasks.js` ima stvarne nazive naloga i firmi. Ostaje u folderu prototipa i nikad ne ide u git.

## 4. Baza

Sve tabele do kolone su u [baza.md](baza.md). Najveća promjena u odnosu na spisak ispod: pauze su u tabeli `time_entries`, zajedno s radom, da baza sama spriječi preklapanje rada i pauze.

| Tabela | Bitno |
|---|---|
| `users` | Microsoft ID, email, uloga, aktivan, početak i kraj rada, jezik |
| `settings` | 150 h, 7,5 h, 25 dana, uz datum od kada vrijede, da izmjena ne mijenja stare mjesece |
| `tasks` | roditelj, naziv, broj, putanja broja (100-12345-111), tekst za pretragu, aktivan, knjiživ, Timr ID |
| `time_entries` | osoba, zadatak, bilješka, početak, kraj |
| `breaks` | osoba, početak, kraj |
| `absences` | vrsta, od, do, pola dana, status, ko je i kada odlučio |
| `balance_entries` | račun sati i račun dana: početno stanje, godišnjih 25, odmor, ispravka |
| `ignored_checks` | zanemarena upozorenja |

- **Stanje je zbir stavki** iz `balance_entries` i rezultata završenih mjeseci, koji se računaju iz unosa. Tako se prenos iz godine u godinu dešava sam.
- **Baza sama brani pravila:** jedinstveni indeks za jedan aktivan tajmer po osobi i exclusion constraint protiv preklapanja.
- `xmin` čuva od toga da dvije izmjene pregaze jedna drugu (u prototipu se prepisuje cijeli dokument).

## 5. API

| Grupa | Šta radi |
|---|---|
| `/auth` | prijava, odjava, ko sam |
| `/tasks` | pretraga, djeca zadatka, zadnje korišteni; admin: dodaj, izmijeni, deaktiviraj |
| `/timer` | start, stop, promjena zadatka, pauza |
| `/entries`, `/breaks` | unosi po periodu, dodaj, izmijeni, obriši |
| `/absences` | zahtjev, povlačenje, odobri, odbij, timski kalendar |
| `/balances` | račun sati i dana |
| `/checks`, `/reports` | upozorenja i izvještaji |
| `/admin` | korisnici, postavke |

React tipovi se generišu iz OpenAPI opisa, da backend i frontend ne odu u različitim smjerovima. Zaposleni u API-ju nikad ne šalje tuđi ID za svoje podatke: osoba se uzima iz prijave.

## 6. Šta se uzima iz prototipa (`Xarp Tec Time 1\index.html`)

| Dio | Gdje | Kako |
|---|---|---|
| Boje, fontovi, logo | 9–25 | CSS varijable se prenose direktno |
| Unos vremena (8 → 08:00, 830 → 08:30) | `parseTime`, 1249 | isto u TypeScriptu, s testovima |
| Tajmer, promjena, pauza | 1500–1560 | pravila idu u backend |
| Neaktivnost od 10 min | `activity`, 1627 | ostaje u browseru |
| Preklapanje i sati po periodu | `overlap`, 1231 | u `XarpTime.Core` |
| Radni dani odmora | `bookingDaysIn`, 1209 | u `XarpTime.Core` |
| Rezultat mjeseca | `monthStats`, 2087 | nova pravila iz tačke 1 |
| Osam provjera | `checksFor`, 2159 | u `XarpTime.Core` |
| Periodi izvještaja | `periodFor`, 2299 | frontend |
| Pretraga zadataka | `rebuildTasks` 949, `buildPal` 2678 | na serveru, najviše 60 rezultata |

**Greške prototipa koje se ne prenose:** svako može izabrati Admin; svako može mijenjati svoj broj dana (1987); otkazan odmor se briše bez traga (2058); mjesec bez ijednog unosa se preskače (2100); izmjena postavki mijenja stare mjesece; pauze i zanemarena upozorenja ostaju samo u browseru; sati poslije ponoći se ne broje u provjeri dana (provjera 7).

## 7. Zadaci

- Jednokratni uvoz iz `Xarp Tec Time 1\tasks.js`: 30 glavnih i preko 100.000 stavki glavnog klijenta. Podaci su čisti (nema duplih ID-eva ni siročadi), ali 30 glavnih nema Timr ID, pa dobijaju naše.
- Prije puštanja u rad uraditi **svjež izvoz iz Timra**, jer je ovaj od 19.10.2026.
- Pretraga po broju (100-12345) i po riječima kroz cijelu putanju, uz `pg_trgm` indeks.
- Ako nalog ne postoji, zaposleni unese broj i radi dalje, kao u prototipu. Adminu se označi „za provjeru“. Zato izvor novih naloga može čekati.

## 8. Faze

Procjena je gruba, za jednu osobu puno radno vrijeme.

| # | Faza | Gotovo kad | Sedmica | Stanje |
|---|---|---|---|---|
| 0 | **Temelj:** git, projekti, Docker baza, testovi, razvojna prijava, izgled i meni, bs/en | aplikacija se pokreće, testovi prolaze | 1 | gotovo |
| 1 | **Zadaci:** uvoz, pretraga, stranica Tasks | preko 100.000 zadataka u bazi, pretraga ispod 300 ms | 1 | gotovo |
| 2 | **Radno vrijeme:** tajmer, pauze, unosi, sedmica | isti dan rada na dva uređaja daje isto stanje | 2,5 | gotovo |
| 3 | **Odsustva:** zahtjevi, odobravanje, kalendar, stanje dana | prolazi cijeli tok zahtjeva | 1,5 | gotovo |
| 4 | **Obračun:** račun sati, zaključavanje, dani bez unosa | svi kontrolni primjeri prolaze | 1,5 | gotovo |
| 5 | **Validacije i izvještaji** (bez PDF-a) | brojevi se slažu s unosima | 1,5 | gotovo |
| 6 | **Admin:** korisnici, početna stanja, postavke, historija | admin sve radi bez diranja baze | 1 | gotovo |
| 7 | **Azure:** Microsoft prijava, objava, backup, sigurnosna provjera | vraćanje iz backupa isprobano | 1 | gotovo lokalno; Azure čeka pretplatu |
| | **Ukupno** | | **11** | |
| 8 | **Probni mjesec** paralelno s Timrom, pa gašenje Timra | jedan mjesec završen i brojevi provjereni | + 1 mjesec | |

**Faza 2, odstupanja od plana:** pauze su u tabeli `time_entries` (vrsta Work ili Break), ne u posebnoj tabeli `breaks`, pa jedan exclusion constraint brani preklapanje i rada i pauza. API je pod `/api/time`. Adminova izmjena tuđih sati uz razlog dolazi u fazi 6, zajedno s historijom izmjena.

**Faza 3, odstupanja od plana:** kalendar tima pokazuje jedan po jedan mjesec. Godišnji pregled i lista „ko je odsutan” iz prototipa nisu napravljeni. Admin još ne unosi odsustvo za drugu osobu i nema broja zahtjeva na čekanju u meniju: to dolazi u fazi 6. Sedmica u radnom vremenu pokazuje odsustvo na danu, ali normu još ne umanjuje: to je obračun u fazi 4. Broj dana godišnje je po osobi (početno 25), a mijenja ga admin u fazi 6.

**Faza 4, odstupanja od plana:** norma (150 h) i dan (7,5 h) su zasad konstante u kodu, a tabela `settings` dolazi u fazi 6. Zaključan mjesec čuva svoje brojke (norma, odrađeno, priznato, odsustva, dani bez unosa), pa kasnija promjena pravila ne mijenja stare mjesece. Zaključavanje je nova stavka adminskog menija (Pregled → Zaključavanje), a API je pod `/api/extra`, `/api/admin/extra` i `/api/admin/months`. Baza sama brani zaključan mjesec: okidači odbijaju svaku izmjenu sati i odsustava u njemu. Mjesec se ne zaključava dok traje, dok radi tajmer ili dok zahtjev u njemu čeka odluku. Radno vrijeme sada broji priznate sate (bolovanje i plaćeno odsustvo) u danu, sedmici i mjesecu. Unos početnih stanja i ispravke računa kroz aplikaciju dolaze u fazi 6; do tada razvojni korisnici imaju početno stanje 0 h na 1.11.2026.

**Faza 5, odstupanja od plana:** provjere se računaju iz unosa pri svakom otvaranju, pa ispravljen problem odmah nestaje. Provjerava se samo ono što se još može promijeniti: od prvog dana poslije zaključanog mjeseca (najviše godinu unazad) do danas. Od osam provjera iz prototipa preklapanje i vrijeme u budućnosti se ne provjeravaju, jer ih baza i API uopšte ne primaju; nova je provjera rada na dan odobrenog odsustva. Zanemaren problem važi za osobu, pa ga vide i ona i admin, s imenom ko ga je zanemario; zanemarivanje i vraćanje su u historiji izmjena. Norma u izvještaju za cijeli mjesec je ona iz zaključavanja (150 h ili srazmjerni dio), a za ostale dane 7,5 h po radnom danu, pa je razlika za mjesec tačno rezultat mjeseca. Izvještaj pamti period i filtere u adresi stranice, pa se može otvoriti iz linka (provjere tako otvaraju dan druge osobe). Broj problema u meniju i PDF za klijenta nisu napravljeni: PDF ostaje u tački 9, a broj u meniju dolazi s ostalim brojevima u fazi 6.

**Faza 6, odstupanja od plana:** nove adminske stranice su Osobe (dodavanje, podaci, početno stanje, ispravke i sve stavke računa) i Historija (filteri po osobi i vrsti izmjene). Dan početnog stanja je zapisan na osobi, a sati i dani početnog stanja su stavke računa kao i sve ostalo: izmjena dodaje stavke koje poništavaju stare i nove stavke, ništa se ne briše. Dan se može pomjeriti samo dok osobi nijedan mjesec nije zaključen. Godišnji dani odmora se dodaju 1. januara, od godine početka rada ili od prvog 1. januara poslije početnog stanja. Kad se promijeni prvi ili zadnji dan rada ili početno stanje, dani godine koja ih više ne dobija se vraćaju ispravkom (napomena `yearlyDays`). Novi broj dana godišnje vrijedi od sljedeće godine. Ispravka računa sati ili dana može imati samo datum poslije zadnjeg zaključanog mjeseca. Pravila (sati radnog dana, mjesečna norma, dani odmora za nove osobe) su u tabeli `settings`, u verzijama koje vrijede od prvog dana mjeseca; verzija se dodaje ili uklanja samo za mjesece koji nisu zaključeni. Admin mijenja tuđe sate na stranici Radno vrijeme, uz izbor osobe, i svaka izmjena traži razlog koji ide u historiju. Odsustvo za drugu osobu admin unosi na stranici Zahtjevi i ono je odmah odobreno. Meni pokazuje broj zahtjeva na čekanju i broj problema u provjerama. Historija vrste i statuse sada piše riječima (stariji razvojni zapisi imaju brojeve), a zadatke i osobe imenom. Datume i brojeve na bosanskom formatira aplikacija, ne browser, jer neki browseri nemaju bosanske podatke i pišu „2026 M12“ ili „Thu“; godina je bez tačke na kraju (3. 12. 2026), da rečenica ne završi s dvije tačke.

**Faza 7, odstupanja od plana:** Microsoft prijava, objava, backup i sigurnosna provjera su napravljeni i provjereni lokalno, ali na Azure još ništa nije postavljeno: za to trebaju pretplata, Microsoft 365 administrator za registraciju aplikacije i tvoja prijava. Cijeli postupak je u `docs/azure.md`, a sve što Azure treba (mreža, baza, Key Vault, aplikacija, logovi, identitet za GitHub) je u `infra/main.bicep`. Vraćanje iz backupa je isprobano lokalno: svih 11 tabela ima isti broj redova, a aplikacija nad vraćenom bazom daje iste odgovore kao nad originalom, osim brojeva verzija redova. Na Azureu se vraćanje isprobava prije puštanja u rad, po uputstvu. Osoba se prvom Microsoft prijavom poveže preko e-mail adrese, a poslije se prepoznaje po Microsoft ID-u, pa promjena e-maila ne smeta; povezivanje ide u historiju. Prvog admina aplikacija doda sama, samo dok je baza prazna. Zadaci iz Timra se na Azureu uvoze kroz aplikaciju (Zadaci → Uvoz iz Timra), jer baza nije dostupna izvana; komandna linija ostaje za razvoj. Objava ide ručno, dugmetom u GitHub Actions, a CI provjerava svaki push. Testovi za prijavu i sigurnost su napisani u ovoj fazi, iako su testovi inače ostavljeni za kasnije, jer su dio sigurnosne provjere. Sigurnosna zaglavlja (CSP) ne dozvoljavaju fontove kao `data:` adrese, pa ih Vite više ne ugrađuje u CSS.

Razvojna prijava ostaje samo u razvoju. Objavljena aplikacija ima samo Microsoft prijavu i ne pokreće se bez nje.

**Izmjena 15.12.2026:** zaključavanje mjeseca i historija izmjena su izbačeni, iz aplikacije i iz baze (tabele `month_closings` i `audit_log` i njihovi triggeri). Račun sati sada broji svaki završen mjesec uživo iz unosa, a mjesec u toku tek kad završi; isto važi za dane bez unosa. Ništa se više ne zaključava: ispravka u prošlom mjesecu ili nova verzija postavki odmah mijenja račun. Adminova izmjena tuđih sati više ne traži razlog, jer se razlog čuvao samo u historiji. Opisi faza iznad su ostali kako su tada napisani.

## 9. Kasnije (ne koči početak)

- **Izvor novih naloga klijenta** kad se Timr ugasi (Timr ima REST API, treba provjeriti).
- **PDF za klijenta.** Mora biti gotov prije gašenja Timra ako se njime pravdaju sati. Slova č, ć, đ se u sadašnjem PDF-u gube, u novom neće.
- Obavještenja, Azure detalji (pretplata, Microsoft 365 administrator), datum početka.
- Provjeriti s knjigovodstvom pravila za odmor i čuvanje evidencije u BiH.

## 10. Sigurnost

- Svaki endpoint ima izričitu dozvolu. Test prolazi kroz sve i provjerava da zaposleni ne može do tuđih podataka ni do admin funkcija.
- Kolege u kalendaru vide samo „odsutan“, ne i razlog.
- Lozinke i ključevi su u Azure Key Vaultu, ne u kodu. Baza nije otvorena na internet.
- Automatski backup baze (35 dana, bilo koji trenutak), uz probno vraćanje prije puštanja u rad. Server baze je zaključan protiv brisanja.
- Šta je provjereno u fazi 7: `docs/azure.md`, „Security, as checked in phase 7“.

## Provjera

1. `docker compose up -d`, pa `dotnet test backend/XarpTime.slnx`: proračuni, kontrolni primjeri i API nad pravom PostgreSQL bazom.
2. `npm test` i `npx playwright test` u `frontend`. Playwright prolazi glavne tokove: prijava, tajmer, pauza, zahtjev za odmor, odobravanje, oba jezika i širina telefona.
3. Uporedba s prototipom: isti unosi kroz `overlap`, `bookingDaysIn` i `parseTime` u Node-u i kroz novi kod moraju dati isto. Razlike su dozvoljene samo gdje su pravila namjerno promijenjena.
4. Ručno: prototip i nova aplikacija jedno pored drugog, stranicu po stranicu.
5. Probni mjesec: sati svih 11 ljudi iz Timra i iz nove aplikacije se porede prije gašenja Timra.
