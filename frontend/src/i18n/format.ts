import i18n from '.'

const inBosnian = () => i18n.language === 'bs'

/**
 * A number with the separators of the language: 100.000 and 7,50 in Bosnian, 100,000 and 7.50 in English. Bosnian
 * swaps the English separators rather than asking the browser, because not every browser has Bosnian number and
 * date data.
 */
export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  const english = new Intl.NumberFormat('en-GB', options).format(value)
  return inBosnian() ? english.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.')) : english
}

export const formatCount = (value: number) => formatNumber(value)

const pad = (value: string) => value.padStart(2, '0')

/** Times are shown in the company's zone, wherever the browser is: 3. 12. 2026, 23:38 or 03/12/2026, 23:38. */
export function formatDateTime(instant: string): string {
  const moment = new Date(instant)
  if (!inBosnian()) {
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Sarajevo' }).format(moment)
  }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Sarajevo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(moment).map((part) => [part.type, part.value]))
  return `${Number(parts.day)}.\u00a0${Number(parts.month)}.\u00a0${parts.year}, ${pad(parts.hour)}:${pad(parts.minute)}`
}

/** Minutes as decimal hours: 450 → 7.50, or 7,50 in Bosnian. Without thousands separators, so it pastes into a spreadsheet. */
export const formatHours = (minutes: number) =>
  formatNumber(minutes / 60, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
