import i18n from '.'

const locale = () => (i18n.language === 'bs' ? 'bs-BA' : 'en-GB')

export const formatCount = (value: number) => value.toLocaleString(locale())

/** Times are shown in the company's zone, wherever the browser is. */
export const formatDateTime = (instant: string) =>
  new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Sarajevo' }).format(new Date(instant))

/** Minutes as decimal hours: 450 → 7.50, or 7,50 in Bosnian. Without thousands separators, so it pastes into a spreadsheet. */
export const formatHours = (minutes: number) =>
  (minutes / 60).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
