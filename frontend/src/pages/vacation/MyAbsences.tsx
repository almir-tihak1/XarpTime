import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { kindColor, statusPill, useAbsenceAction, useDays } from '../../absences/absences'
import { api, type AbsenceView } from '../../api/client'
import { formatDateTime } from '../../i18n/format'
import { useToast } from '../../shell/useToast'
import { dateRange } from '../../time/time'
import css from './VacationPage.module.css'

/**
 * Every absence of the person, newest first. Nothing is deleted: withdrawn and cancelled ones stay visible. An absence
 * that begins in a closed month cannot change any more.
 */
export function MyAbsences({ absences, isAdmin, closedThrough }: { absences: AbsenceView[]; isAdmin: boolean; closedThrough: string | null }) {
  const { t } = useTranslation()
  return (
    <section className="card" aria-labelledby="my-absences-title">
      <h2 id="my-absences-title">{t('vacation.mine.title')}</h2>
      {absences.length === 0 ? <p className="empty">{t('vacation.mine.empty')}</p> : (
        <div className={css.tableWrap}>
          <table className={css.table}>
            <thead>
              <tr>
                <th>{t('vacation.mine.dates')}</th>
                <th>{t('vacation.mine.kind')}</th>
                <th className={css.number}>{t('vacation.mine.days')}</th>
                <th>{t('vacation.mine.status')}</th>
                <th>{t('vacation.mine.note')}</th>
                <th><span className="sr-only">{t('vacation.mine.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {absences.map((absence) => (
                <Row key={absence.id} absence={absence} isAdmin={isAdmin} locked={closedThrough !== null && absence.firstDay <= closedThrough} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Row({ absence, isAdmin, locked }: { absence: AbsenceView; isAdmin: boolean; locked: boolean }) {
  const { t } = useTranslation()
  const toast = useToast()
  const daysText = useDays()
  const [confirming, setConfirming] = useState(false)
  const cancel = useAbsenceAction(() => api.cancelAbsence(absence.id, absence.version))
  const { status } = absence

  // A waiting request is withdrawn at once; cancelling an approved one goes to an admin (an admin's own: at once).
  const action = locked ? null
    : status === 'pending' ? t('vacation.mine.withdraw')
    : status === 'approved' ? (isAdmin ? t('vacation.mine.cancel') : t('vacation.mine.askCancel'))
    : null
  const done = status === 'pending' ? t('vacation.mine.withdrawn') : isAdmin ? t('vacation.mine.cancelled') : t('vacation.mine.cancelAsked')

  return (
    <tr className={status === 'pending' || status === 'approved' || status === 'cancelRequested' ? undefined : css.inactive}>
      <td className="num">{dateRange(absence.firstDay, absence.lastDay)}</td>
      <td>
        <span className={css.kind}><i style={{ background: kindColor(absence.kind) }} />{t(`absence.kind.${absence.kind}`)}{absence.halfDay && ` ${t('absence.half')}`}</span>
      </td>
      <td className={`num ${css.number}`}>{daysText(absence.days)}</td>
      <td>
        <span className={`pill ${statusPill(status)}`}>{t(`absence.status.${status}`)}</span>
        {absence.decidedBy && absence.decidedAt && status !== 'pending' && status !== 'withdrawn' && status !== 'cancelRequested' && (
          <small className={css.decided}>{t('vacation.mine.decidedBy', { name: absence.decidedBy, date: formatDateTime(absence.decidedAt) })}</small>
        )}
        {absence.decisionNote && <small className={css.decided}>“{absence.decisionNote}”</small>}
      </td>
      <td className={css.note}>{absence.note ?? '—'}</td>
      <td className={css.actions}>
        {locked && (status === 'approved' || status === 'pending' || status === 'cancelRequested') && <small className={css.locked}>{t('vacation.mine.locked')}</small>}
        {action && !confirming && <button type="button" className="btn sm ghost" onClick={() => setConfirming(true)}>{action}</button>}
        {action && confirming && (
          <>
            <button
              type="button" className="btn sm primary" disabled={cancel.isPending}
              onClick={() => cancel.mutate(undefined, { onSuccess: () => toast(done), onSettled: () => setConfirming(false) })}
            >
              {action}
            </button>
            <button type="button" className="btn sm" onClick={() => setConfirming(false)}>{t('vacation.mine.keep')}</button>
          </>
        )}
      </td>
    </tr>
  )
}
