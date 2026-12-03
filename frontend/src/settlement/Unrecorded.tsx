import { useTranslation } from 'react-i18next'
import { useDays } from '../absences/absences'
import type { MonthView } from '../api/client'
import { shortDate } from '../time/time'
import css from './Unrecorded.module.css'

/**
 * Workdays without any entry or absence: how many, and which behind a click. Each takes a vacation day once the month
 * is closed. In the running month they count only up to yesterday.
 */
export function Unrecorded({ month }: { month: MonthView }) {
  const { t } = useTranslation()
  const daysText = useDays()
  if (month.unrecorded === 0) return <span className={css.none}>—</span>
  return (
    <details className={css.dates}>
      <summary>
        <span className="num">{daysText(month.unrecorded)}</span>
        {month.state === 'running' && <small> · {t('extra.upToYesterday')}</small>}
      </summary>
      <span className="num">{month.unrecordedDates.map((date) => shortDate(date)).join(', ')}</span>
    </details>
  )
}
