export const en = {
  app: { name: 'Xarp Tec Time', slogan: 'Transforming ideas into reality' },
  nav: {
    time: 'Time', overview: 'Overview', administration: 'Administration',
    hours: 'Working hours', vacation: 'Vacation', extra: 'Extra hours', checks: 'Validations',
    reports: 'Reports', requests: 'Requests', tasks: 'Tasks', settings: 'Settings',
    main: 'Main menu', signOut: 'Sign out',
  },
  role: { admin: 'Admin', employee: 'Employee' },
  language: { label: 'Language' },
  login: {
    headline: 'Every working hour, vacation day and extra hour in one place.',
    intro: 'Record time on Acme GmbH orders and all other tasks, book vacation, and see your extra hours every month.',
    hoursText: 'Start, switch, take a break, fix any entry.',
    vacationText: 'Book days off and follow approvals.',
    extraText: 'Plus and minus against 150 h a month.',
    reportsText: 'Any period, by person and by task.',
    title: 'Sign in',
    devIntro: 'Development sign-in. Choose a person.',
    devNote: 'This sign-in exists only on a developer\'s computer. Microsoft sign-in replaces it.',
    unavailable: 'Sign-in is not set up here yet.',
    failed: 'Signing in did not work. Try again.',
  },
  page: { comingSoon: 'This page is built in phase {{phase}}.' },
  error: { noServer: 'The server does not answer.', retry: 'Try again', notFound: 'This page does not exist.', notAllowed: 'Only admins can open this page.', languageFailed: 'The language could not be saved.' },
  loading: 'Loading…',
}

export type Translation = typeof en
