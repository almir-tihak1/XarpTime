import type { Translation } from './en'

export const bs: Translation = {
  app: { name: 'Xarp Tec Time', slogan: 'Transforming ideas into reality' },
  nav: {
    time: 'Vrijeme', overview: 'Pregled', administration: 'Administracija',
    hours: 'Radno vrijeme', vacation: 'Odmor', extra: 'Prekovremeni', checks: 'Provjere',
    reports: 'Izvještaji', requests: 'Zahtjevi', tasks: 'Zadaci', settings: 'Postavke',
    main: 'Glavni meni', signOut: 'Odjava',
  },
  role: { admin: 'Admin', employee: 'Zaposleni' },
  language: { label: 'Jezik' },
  login: {
    headline: 'Svaki radni sat, dan odmora i prekovremeni na jednom mjestu.',
    intro: 'Bilježi vrijeme na Acme GmbH nalozima i svim drugim zadacima, zatraži odmor i prati prekovremene iz mjeseca u mjesec.',
    hoursText: 'Pokreni, promijeni zadatak, uzmi pauzu, ispravi unos.',
    vacationText: 'Zatraži slobodne dane i prati odobrenja.',
    extraText: 'Plus i minus prema 150 h mjesečno.',
    reportsText: 'Bilo koji period, po osobi i po zadatku.',
    title: 'Prijava',
    devIntro: 'Razvojna prijava. Izaberi osobu.',
    devNote: 'Ova prijava postoji samo na računaru za razvoj. Zamijenit će je Microsoft prijava.',
    unavailable: 'Prijava ovdje još nije podešena.',
    failed: 'Prijava nije uspjela. Pokušaj ponovo.',
  },
  page: { comingSoon: 'Ova stranica se pravi u fazi {{phase}}.' },
  error: {
    noServer: 'Server ne odgovara.', retry: 'Pokušaj ponovo', notFound: 'Ova stranica ne postoji.',
    notAllowed: 'Ovu stranicu može otvoriti samo admin.', languageFailed: 'Jezik nije sačuvan.',
  },
  loading: 'Učitavanje…',
}
