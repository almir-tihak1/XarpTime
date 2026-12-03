import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { absenceKinds, formatDays, useAbsenceAction, useDays, workdays } from '../../absences/absences'
import { api, type AbsenceKind, type AbsenceRequest, type DaysBalance } from '../../api/client'
import { useRuleNumbers } from '../../rules/rules'
import { useToast } from '../../shell/useToast'
import { addDays, dateWithYear } from '../../time/time'
import css from './VacationPage.module.css'

export interface Range {
  from: string
  to: string
}

/** A request for days away. An admin's own absence is approved at once. Days in a closed month cannot be asked for. */
export function AbsenceForm({ balance, isAdmin, closedThrough, range, onRange }: {
  balance: DaysBalance
  isAdmin: boolean
  closedThrough: string | null
  range: Range
  onRange: (range: Range) => void
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const daysText = useDays()
  const rules = useRuleNumbers()
  const [kind, setKind] = useState<AbsenceKind>('vacation')
  const [halfDay, setHalfDay] = useState(false)
  const [note, setNote] = useState('')
  const send = useAbsenceAction((request: AbsenceRequest) => api.requestAbsence(request))

  const oneDay = range.from !== '' && range.from === range.to
  const half = halfDay && oneDay && kind === 'vacation'
  const ready = range.from !== '' && range.to !== '' && range.to >= range.from
  const days = ready ? workdays(range.from, range.to, half) : 0
  const leftAfter = balance.left - days
  const inClosed = ready && closedThrough !== null && range.from <= closedThrough

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || days === 0 || inClosed) return
    send.mutate({ kind, firstDay: range.from, lastDay: range.to, halfDay: half, note: note.trim() || null }, {
      onSuccess: () => {
        toast(isAdmin ? t('vacation.form.saved') : t('vacation.form.sent'))
        setNote('')
        setHalfDay(false)
        onRange({ from: '', to: '' })
      },
    })
  }

  return (
    <aside className="card" aria-labelledby="absence-form-title">
      <h2 id="absence-form-title">{isAdmin ? t('vacation.form.titleAdmin') : t('vacation.form.title')}</h2>
      <p className="sub">{isAdmin ? t('vacation.form.subAdmin') : t('vacation.form.sub')}</p>
      <form className={css.form} onSubmit={submit}>
        <label className={`field ${css.full}`}>
          <span className="lbl">{t('vacation.form.kind')}</span>
          <select className="input" value={kind} onChange={(event) => setKind(event.target.value as AbsenceKind)}>
            {absenceKinds.map((k) => <option key={k} value={k}>{t(`absence.kind.${k}`)}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.from')}</span>
          <input
            className="input num" type="date" required value={range.from} min={closedThrough ? addDays(closedThrough, 1) : undefined}
            onChange={(event) => {
              const from = event.target.value
              onRange({ from, to: !range.to || range.to < from ? from : range.to })
            }}
          />
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.to')}</span>
          <input
            className="input num" type="date" required value={range.to} min={range.from || undefined}
            onChange={(event) => onRange({ from: range.from || event.target.value, to: event.target.value })}
          />
        </label>
        {kind === 'vacation' && (
          <label className={`chk ${css.full}`}>
            <input type="checkbox" checked={half} disabled={!oneDay} onChange={(event) => setHalfDay(event.target.checked)} />
            {t('vacation.form.half')}
          </label>
        )}
        <label className={`field ${css.full}`}>
          <span className="lbl">{t('vacation.form.note')}</span>
          <input
            className="input" autoComplete="off" maxLength={500} value={note} placeholder={t('vacation.form.notePlaceholder')}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <div className={`${css.summary} ${css.full}`} aria-live="polite">
          {!ready ? <span className="sub">{t('vacation.form.pick')}</span>
            : inClosed && closedThrough ? <span className="error">{t('vacation.form.closed', { date: dateWithYear(closedThrough) })}</span>
            : days === 0 ? <span className="sub">{t('vacation.form.noWorkdays')}</span>
            : (
              <>
                <b>{daysText(days)}</b>
                {kind === 'vacation'
                  ? <span className="sub">{t('vacation.form.leftAfter')} <b className={leftAfter < 0 ? css.negative : undefined}>{formatDays(leftAfter)}</b></span>
                  : <span className="sub">{t(kind === 'unpaidLeave' ? 'vacation.form.unpaid' : 'vacation.form.recognised', rules)}</span>}
              </>
            )}
        </div>
        <button type="submit" className={`btn primary ${css.full}`} disabled={!ready || days === 0 || inClosed || send.isPending}>
          {isAdmin ? t('vacation.form.save') : t('vacation.form.send')}
        </button>
      </form>
    </aside>
  )
}
