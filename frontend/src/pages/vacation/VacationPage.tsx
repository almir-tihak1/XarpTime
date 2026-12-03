import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { absenceKeys, formatDays } from '../../absences/absences'
import { TeamCalendar } from '../../absences/TeamCalendar'
import { api, type DaysBalance } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { companyClock } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { AbsenceForm, type Range } from './AbsenceForm'
import { MyAbsences } from './MyAbsences'
import css from './VacationPage.module.css'

export function VacationPage() {
  const { t } = useTranslation()
  const me = useMe()
  const mine = useQuery({ queryKey: absenceKeys.mine, queryFn: api.myAbsences })
  const [today] = useState(() => companyClock(Date.now()).date)
  const [range, setRange] = useState<Range>({ from: '', to: '' })
  const isAdmin = me.data?.role === 'admin'

  /** Two clicks in your own row of the calendar choose the first and the last day. */
  function pick(day: string) {
    setRange((current) => (current.from && current.from === current.to && day > current.from ? { from: current.from, to: day } : { from: day, to: day }))
  }

  const header = <PageHeader title={t('nav.vacation')} intro={t('vacation.intro')} />
  if (!mine.data) {
    return (
      <>
        {header}
        {mine.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void mine.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }

  return (
    <>
      {header}
      <Balance balance={mine.data.balance} />
      <div className={css.grid}>
        <TeamCalendar today={today} picking={{ onPick: pick, from: range.from, to: range.to }} />
        <AbsenceForm balance={mine.data.balance} isAdmin={isAdmin} closedThrough={mine.data.closedThrough} range={range} onRange={setRange} />
      </div>
      <MyAbsences absences={mine.data.absences} isAdmin={isAdmin} closedThrough={mine.data.closedThrough} />
    </>
  )
}

function Balance({ balance }: { balance: DaysBalance }) {
  const { t } = useTranslation()
  const { year, left, carriedOver, allowance, planned, requested, unrecorded } = balance
  // Workdays without any entry in closed months took vacation days too.
  const taken = balance.taken + unrecorded
  const total = Math.max(carriedOver + allowance, taken + planned + requested, 1)
  const share = (days: number) => `${Math.max(0, (days / total) * 100)}%`
  return (
    <section aria-label={t('vacation.balance')}>
      <div className={css.kpis}>
        <div className={css.main}>
          <span className="lbl">{t('vacation.left')}</span>
          <b className={left < 0 ? css.negative : undefined}>{formatDays(left)}</b>
          <small>{left < 0 ? t('vacation.leftNegative') : t('vacation.leftNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('vacation.allowance', { year })}</span>
          <b>{formatDays(allowance)}</b>
          <small>{t('vacation.allowanceNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('vacation.carried')}</span>
          <b>{formatDays(carriedOver)}</b>
          <small>{t('vacation.carriedNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('vacation.taken', { year })}</span>
          <b>{formatDays(taken)}</b>
          <small>{unrecorded > 0 ? t('vacation.takenUnrecorded', { n: formatDays(unrecorded) }) : t('vacation.takenNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('vacation.planned')}</span>
          <b>{formatDays(planned)} · {formatDays(requested)}</b>
          <small>{t('vacation.plannedNote')}</small>
        </div>
      </div>
      <div className={css.stack} aria-hidden="true">
        <i style={{ width: share(taken), background: 'var(--brand)' }} />
        <i style={{ width: share(planned), background: 'var(--brand-2)' }} />
        <i style={{ width: share(requested), background: 'var(--warn)' }} />
      </div>
      <div className={css.legend}>
        <span><i style={{ background: 'var(--brand)' }} />{t('vacation.legend.taken')}</span>
        <span><i style={{ background: 'var(--brand-2)' }} />{t('vacation.legend.planned')}</span>
        <span><i style={{ background: 'var(--warn)' }} />{t('vacation.legend.requested')}</span>
        <span><i style={{ background: 'var(--sunken)' }} />{t('vacation.legend.free')}</span>
      </div>
    </section>
  )
}
