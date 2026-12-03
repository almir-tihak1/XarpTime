import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useDays } from '../../absences/absences'
import { api, type CloseResult, type MonthOverview, type MonthPerson, type MonthView } from '../../api/client'
import { formatDateTime } from '../../i18n/format'
import { monthPill, settlementKeys, signedHm, tone, useAbsenceSummary, useMonthAction } from '../../settlement/settlement'
import { Unrecorded } from '../../settlement/Unrecorded'
import { useToast } from '../../shell/useToast'
import { addMonths, companyClock, dateWithYear, hm, monthStart, monthTitle } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import css from './MonthsPage.module.css'

/**
 * Admins close months here. Closing puts each person's month result on the hours account and takes a vacation day for
 * each workday without any entry; then nothing in the month can change until it is reopened with a reason.
 */
export function MonthsPage() {
  const { t } = useTranslation()
  const [thisMonth] = useState(() => monthStart(companyClock(Date.now()).date))
  // Null: the month the API suggests, the oldest one someone still has to close.
  const [month, setMonth] = useState<string | null>(null)
  const overview = useQuery({
    queryKey: settlementKeys.month(month), queryFn: () => api.monthOverview(month ?? undefined), placeholderData: keepPreviousData,
  })
  const shown = month ?? overview.data?.month ?? null

  const header = (
    <PageHeader title={t('nav.months')} intro={t('months.intro')}>
      <span className="spacer" />
      {shown && (
        <div className={css.monthNav}>
          <button type="button" className="btn sm ghost" aria-label={t('months.previous')} onClick={() => setMonth(addMonths(shown, -1))}>←</button>
          <span className={css.monthLabel} aria-live="polite">{monthTitle(shown)}</span>
          <button type="button" className="btn sm ghost" aria-label={t('months.next')} disabled={shown >= thisMonth} onClick={() => setMonth(addMonths(shown, 1))}>→</button>
          <button type="button" className="btn sm" disabled={month === null} onClick={() => setMonth(null)}>{t('months.oldestOpen')}</button>
        </div>
      )}
    </PageHeader>
  )
  if (!overview.data) {
    return (
      <>
        {header}
        {overview.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void overview.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }

  return (
    <>
      {header}
      <Month overview={overview.data} onShown={setMonth} />
      <p className={css.rules}>{t('months.rules')}</p>
    </>
  )
}

/** <c>onShown</c> keeps a month in view after a change, even if the API would now suggest another one. */
function Month({ overview, onShown }: { overview: MonthOverview; onShown: (month: string) => void }) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const counted = overview.people.filter((p) => p.state !== 'beforeStart')
  const closed = counted.filter((p) => p.state === 'closed')
  const ready = counted.filter((p) => p.state === 'ready')
  const names = new Map(overview.people.map((p) => [p.id, p.name]))
  const reportClosing = useReport(names)
  const closeAll = useMonthAction((people: string[]) => api.closeMonth(overview.month, people))

  return (
    <section className="card" aria-labelledby="month-title">
      <div className={css.top}>
        <div>
          <h2 id="month-title" className={css.title}>{monthTitle(overview.month)}</h2>
          <p className="sub">{t('months.summary', { closed: closed.length, total: counted.length })}</p>
        </div>
        <span className="spacer" />
        {ready.length > 0 && !confirming && (
          <button type="button" className="btn primary" onClick={() => setConfirming(true)}>{t('months.closeAll', { n: ready.length })}</button>
        )}
      </div>
      {confirming && ready.length > 0 && (
        <div className={css.confirm} role="alert">
          <p>
            <b>{t('months.confirmAll', { month: monthTitle(overview.month), n: ready.length })}</b>{' '}
            {t('months.confirmNote')}
          </p>
          <p className={css.who}>{ready.map((p) => p.name).join(', ')}</p>
          <div className={css.buttons}>
            <button
              type="button" className="btn sm primary" disabled={closeAll.isPending}
              onClick={() => closeAll.mutate(ready.map((p) => p.id), {
                onSuccess: (result) => { setConfirming(false); onShown(result.overview.month); reportClosing(result) },
              })}
            >
              {t('months.confirm')}
            </button>
            <button type="button" className="btn sm" onClick={() => setConfirming(false)}>{t('months.back')}</button>
          </div>
        </div>
      )}
      {!overview.isOver && <p className={css.notice}>{t('months.notOver', { date: dateWithYear(addMonths(overview.month, 1)) })}</p>}
      {overview.people.length === 0 ? <p className="empty">{t('months.nobody')}</p> : (
        <ul className={css.list}>
          {overview.people.map((person) => (
            <PersonRow key={person.id} person={person} month={overview.month} onShown={onShown} report={reportClosing} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Tells how a closing went: how many were closed, and who was not and why. */
function useReport(names: Map<string, string>) {
  const { t } = useTranslation()
  const toast = useToast()
  return (result: CloseResult) => {
    if (result.refused.length === 0) return toast(t('months.toast.closed'))
    toast(t('months.toast.refused', {
      list: result.refused.map((r) => `${names.get(r.personId) ?? '?'}: ${t(`months.error.${r.code}`, { defaultValue: t('months.error.failed') })}`).join(' · '),
    }))
  }
}

function PersonRow({ person, month, onShown, report }: {
  person: MonthPerson
  month: string
  onShown: (month: string) => void
  report: (result: CloseResult) => void
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const daysText = useDays()
  const [asking, setAsking] = useState<'close' | 'reopen' | null>(null)
  const [reason, setReason] = useState('')
  const close = useMonthAction(() => api.closeMonth(month, [person.id]))
  const reopen = useMonthAction(() => api.reopenMonth(month, person.id, person.version ?? 0, reason))
  const view = person.figures
  const busy = close.isPending || reopen.isPending

  function stop() {
    setAsking(null)
    setReason('')
  }

  return (
    <li className={`${css.row} ${person.state === 'beforeStart' ? css.inactive : ''}`}>
      <div className={css.person}>
        <b>{person.name}</b>
        <span className={css.pills}>
          <span className={`pill ${monthPill(person.state)}`}>{t(`months.state.${person.state}`)}</span>
          {!person.isActive && <span className="pill ex">{t('months.inactive')}</span>}
        </span>
      </div>
      {view ? <Figures view={view} /> : <p className={css.muted}>{t('months.beforeStart')}</p>}
      <div className={css.status}>
        <Status person={person} />
      </div>
      <div className={css.actions}>
        {person.state === 'ready' && !asking && (
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => setAsking('close')}>{t('months.close')}</button>
        )}
        {person.state === 'closed' && !asking && (
          <button
            type="button" className="btn sm" disabled={busy || !person.canReopen} onClick={() => setAsking('reopen')}
            title={person.canReopen ? undefined : t('months.laterFirst')}
          >
            {t('months.reopen')}
          </button>
        )}
      </div>
      {asking === 'close' && view && (
        <div className={css.inline} role="alert">
          <p>{t('months.confirmOne', { month: monthTitle(month), name: person.name, result: signedHm(view.result), days: daysText(view.unrecorded) })}</p>
          <button
            type="button" className="btn sm primary" disabled={busy}
            onClick={() => close.mutate(undefined, { onSuccess: (result) => { stop(); onShown(result.overview.month); report(result) } })}
          >
            {t('months.confirm')}
          </button>
          <button type="button" className="btn sm" onClick={stop}>{t('months.back')}</button>
        </div>
      )}
      {asking === 'reopen' && (
        <form
          className={css.inline}
          onSubmit={(event) => {
            event.preventDefault()
            if (!reason.trim()) return toast(t('months.error.required'))
            reopen.mutate(undefined, { onSuccess: (result) => { stop(); onShown(result.month); toast(t('months.toast.reopened')) } })
          }}
        >
          <input
            className="input" autoFocus autoComplete="off" maxLength={500} required value={reason} placeholder={t('months.reason')}
            aria-label={t('months.reason')} onChange={(event) => setReason(event.target.value)}
          />
          <button type="submit" className="btn sm primary" disabled={busy}>{t('months.confirmReopen')}</button>
          <button type="button" className="btn sm" onClick={stop}>{t('months.back')}</button>
        </form>
      )}
      {person.reopenings.length > 0 && (
        <details className={css.history}>
          <summary>{t('months.history', { n: person.reopenings.length })}</summary>
          <ul>
            {person.reopenings.map((r) => (
              <li key={r.reopenedAt}>
                {t('months.historyRow', {
                  closed: formatDateTime(r.closedAt), reopened: formatDateTime(r.reopenedAt), name: r.reopenedBy,
                  result: signedHm(r.result), days: daysText(r.unrecorded),
                })}
                <span className={css.reason}>“{r.reason}”</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

/** The month's numbers: norm, worked, recognized, the result and the days without any entry. */
function Figures({ view }: { view: MonthView }) {
  const { t } = useTranslation()
  const away = useAbsenceSummary()(view)
  return (
    <dl className={css.figures}>
      <div><dt>{t('extra.col.norm')}</dt><dd className="num">{hm(view.norm)}</dd></div>
      <div><dt>{t('extra.col.worked')}</dt><dd className="num">{hm(view.worked)}</dd></div>
      <div><dt>{t('extra.col.recognized')}</dt><dd className="num">{view.recognized ? hm(view.recognized) : '—'}</dd></div>
      <div><dt>{t('extra.col.result')}</dt><dd className={`num ${css.result}`} style={{ color: tone(view.result) }}>{signedHm(view.result)}</dd></div>
      <div><dt>{t('extra.col.unrecorded')}</dt><dd><Unrecorded month={view} /></dd></div>
      {away && <div className={css.wide}><dt>{t('extra.col.away')}</dt><dd>{away}</dd></div>}
    </dl>
  )
}

/** What happens next for the person: who closed the month, what stops it, or what the accounts will be after it. */
function Status({ person }: { person: MonthPerson }) {
  const { t } = useTranslation()
  const daysText = useDays()
  const view = person.figures
  const after = person.balance != null && person.daysLeft != null && (
    <small>
      {person.state === 'closed' ? t('months.afterClosed') : t('months.afterReady')}{' '}
      <b className="num" style={{ color: tone(person.balance) }}>{signedHm(person.balance)} h</b> · {t('months.daysLeft', { days: daysText(person.daysLeft) })}
    </small>
  )
  switch (person.state) {
    case 'closed':
      return (
        <>
          {view?.closedBy && view.closedAt && <small>{t('months.closedBy', { name: view.closedBy, date: formatDateTime(view.closedAt) })}</small>}
          {after}
        </>
      )
    case 'ready':
      return after || null
    case 'blocked':
      return (
        <>
          <small className={css.blocker}>
            {person.blocker === 'earlierOpen' && person.waitsFor
              ? t('months.blocker.earlierOpen', { month: monthTitle(person.waitsFor) })
              : t(`months.blocker.${person.blocker ?? 'monthNotOver'}`, { defaultValue: t('months.blocker.monthNotOver') })}
            {person.blocker === 'openRequests' && <> <Link to="/requests">{t('months.toRequests')}</Link></>}
          </small>
          {after}
        </>
      )
    default:
      return null
  }
}
