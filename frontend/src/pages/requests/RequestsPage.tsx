import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { absenceKeys, formatDays, kindColor, statusPill, useAbsenceAction, useDays } from '../../absences/absences'
import { TeamCalendar } from '../../absences/TeamCalendar'
import { api, type AbsenceDecisionKind, type AdminAbsence } from '../../api/client'
import { formatDateTime } from '../../i18n/format'
import { useToast } from '../../shell/useToast'
import { companyClock, dateRange } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { EnterAbsence } from './EnterAbsence'
import css from './RequestsPage.module.css'

/** Admins decide on absence requests and cancellations. Every decision stays in the history. */
export function RequestsPage() {
  const { t } = useTranslation()
  const list = useQuery({ queryKey: absenceKeys.admin, queryFn: api.adminAbsences, refetchInterval: 60_000 })
  const [today] = useState(() => companyClock(Date.now()).date)
  const [entering, setEntering] = useState(false)

  const header = (
    <PageHeader title={t('nav.requests')} intro={t('requests.intro')}>
      <span className="spacer" />
      <button type="button" className="btn" aria-expanded={entering} onClick={() => setEntering(!entering)}>
        {entering ? t('requests.enter.close') : `+ ${t('requests.enter.open')}`}
      </button>
    </PageHeader>
  )
  if (!list.data) {
    return (
      <>
        {header}
        {list.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void list.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }

  return (
    <>
      {header}
      {entering && <EnterAbsence onDone={() => setEntering(false)} />}
      <section className="card" aria-labelledby="open-title">
        <h2 id="open-title">{t('requests.open')}{list.data.open.length > 0 && <span className={css.count}>{list.data.open.length}</span>}</h2>
        {list.data.open.length === 0 ? <p className="empty">{t('requests.openEmpty')}</p> : (
          <ul className={css.list}>
            {list.data.open.map((row) => <OpenRow key={row.absence.id} row={row} />)}
          </ul>
        )}
      </section>
      <TeamCalendar today={today} />
      <section className="card" aria-labelledby="decided-title">
        <h2 id="decided-title">{t('requests.decided')}</h2>
        {list.data.decided.length === 0 ? <p className="empty">{t('requests.decidedEmpty')}</p> : (
          <ul className={css.list}>
            {list.data.decided.map((row) => <DecidedRow key={row.absence.id} row={row} />)}
          </ul>
        )}
      </section>
    </>
  )
}

/** Who, when, what and how many days: the same in both lists. */
function Summary({ row }: { row: AdminAbsence }) {
  const { t } = useTranslation()
  const daysText = useDays()
  const { absence } = row
  return (
    <div className={css.summary}>
      <b className={css.person}>{row.personName}</b>
      <span className={css.when}>
        <span className="num">{dateRange(absence.firstDay, absence.lastDay)}</span>
        <span className={css.kind}><i style={{ background: kindColor(absence.kind) }} />{t(`absence.kind.${absence.kind}`)}{absence.halfDay && ` ${t('absence.half')}`}</span>
        <span className="num">{daysText(absence.days)}</span>
      </span>
      {absence.note && <span className={css.note}>“{absence.note}”</span>}
    </div>
  )
}

function OpenRow({ row }: { row: AdminAbsence }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [asking, setAsking] = useState<'reject' | 'cancel' | null>(null)
  const [reason, setReason] = useState('')
  const decide = useAbsenceAction((decision: AbsenceDecisionKind) => api.decideAbsence(row.absence.id, decision, row.absence.version, reason))
  const { absence } = row
  const cancelAsked = absence.status === 'cancelRequested'
  const vacation = absence.kind === 'vacation'
  // Days left once this is decided the way the person asks: an approval takes the days, a cancellation gives them back.
  const after = cancelAsked ? row.daysLeft + absence.days : row.daysLeft - absence.days

  function run(decision: AbsenceDecisionKind, done: string) {
    decide.mutate(decision, { onSuccess: () => toast(done) })
  }

  return (
    <li className={css.row}>
      <Summary row={row} />
      <div className={css.meta}>
        <span className={`pill ${statusPill(absence.status)}`}>{t(`absence.status.${absence.status}`)}</span>
        <small>{t('requests.asked', { date: formatDateTime(absence.requestedAt) })}</small>
        {vacation && (
          <small>
            {t('requests.leftNow', { left: formatDays(row.daysLeft) })} · {t('requests.leftAfter')}{' '}
            <b className={after < 0 ? css.negative : undefined}>{formatDays(after)}</b>
          </small>
        )}
        {cancelAsked && <small>{t('requests.cancelAsked')}</small>}
      </div>
      {asking ? (
        <form
          className={css.reason}
          onSubmit={(event) => {
            event.preventDefault()
            run(asking, asking === 'reject' ? t('requests.toast.rejected') : t('requests.toast.cancelled'))
          }}
        >
          <input
            className="input" autoFocus autoComplete="off" maxLength={500} value={reason} placeholder={t('requests.reason')}
            aria-label={t('requests.reason')} onChange={(event) => setReason(event.target.value)}
          />
          <button type="submit" className="btn sm primary" disabled={decide.isPending}>
            {asking === 'reject' ? t('requests.confirmReject') : t('requests.confirmCancel')}
          </button>
          <button type="button" className="btn sm" onClick={() => { setAsking(null); setReason('') }}>{t('requests.back')}</button>
        </form>
      ) : (
        <div className={css.actions}>
          {cancelAsked ? (
            <>
              <button type="button" className="btn sm primary" disabled={decide.isPending} onClick={() => setAsking('cancel')}>{t('requests.cancel')}</button>
              <button type="button" className="btn sm" disabled={decide.isPending} onClick={() => run('keep', t('requests.toast.kept'))}>{t('requests.keep')}</button>
            </>
          ) : (
            <>
              <button type="button" className="btn sm primary" disabled={decide.isPending} onClick={() => run('approve', t('requests.toast.approved'))}>{t('requests.approve')}</button>
              <button type="button" className="btn sm" disabled={decide.isPending} onClick={() => setAsking('reject')}>{t('requests.reject')}</button>
            </>
          )}
        </div>
      )}
    </li>
  )
}

function DecidedRow({ row }: { row: AdminAbsence }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const cancel = useAbsenceAction(() => api.decideAbsence(row.absence.id, 'cancel', row.absence.version, reason))
  const { absence } = row

  return (
    <li className={`${css.row} ${absence.status === 'approved' ? '' : css.inactive}`}>
      <Summary row={row} />
      <div className={css.meta}>
        <span className={`pill ${statusPill(absence.status)}`}>{t(`absence.status.${absence.status}`)}</span>
        {absence.decidedBy && absence.decidedAt && <small>{t('vacation.mine.decidedBy', { name: absence.decidedBy, date: formatDateTime(absence.decidedAt) })}</small>}
        {absence.decisionNote && <small>“{absence.decisionNote}”</small>}
        {row.locked && absence.status === 'approved' && <small>{t('requests.locked')}</small>}
      </div>
      {absence.status === 'approved' && !row.locked && (asking ? (
        <form className={css.reason} onSubmit={(event) => { event.preventDefault(); cancel.mutate(undefined, { onSuccess: () => toast(t('requests.toast.cancelled')) }) }}>
          <input
            className="input" autoFocus autoComplete="off" maxLength={500} value={reason} placeholder={t('requests.reason')}
            aria-label={t('requests.reason')} onChange={(event) => setReason(event.target.value)}
          />
          <button type="submit" className="btn sm primary" disabled={cancel.isPending}>{t('requests.confirmCancel')}</button>
          <button type="button" className="btn sm" onClick={() => { setAsking(false); setReason('') }}>{t('requests.back')}</button>
        </form>
      ) : (
        <div className={css.actions}>
          <button type="button" className="btn sm ghost" onClick={() => setAsking(true)}>{t('requests.cancel')}</button>
        </div>
      ))}
    </li>
  )
}
