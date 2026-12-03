import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { absenceKinds, useAbsenceAction, useDays, workdays } from '../../absences/absences'
import { api, type AbsenceKind, type AdminAbsenceRequest } from '../../api/client'
import css from './RequestsPage.module.css'

/**
 * An absence an admin enters for someone, such as sick leave reported by phone. It needs no request: it is approved
 * at once, a vacation takes its days, and the history shows who entered it.
 */
export function EnterAbsence({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  const daysText = useDays()
  const users = useQuery({ queryKey: ['users'], queryFn: api.users })
  const [person, setPerson] = useState('')
  const [kind, setKind] = useState<AbsenceKind>('sick')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [halfDay, setHalfDay] = useState(false)
  const [note, setNote] = useState('')
  const send = useAbsenceAction((request: AdminAbsenceRequest) => api.enterAbsence(request), t('requests.enter.saved'))

  const people = (users.data ?? []).filter((u) => u.isActive).sort((a, b) => a.name.localeCompare(b.name))
  const oneDay = from !== '' && from === to
  const half = halfDay && oneDay && kind === 'vacation'
  const ready = person !== '' && from !== '' && to !== '' && to >= from
  const days = from && to && to >= from ? workdays(from, to, half) : 0

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || days === 0) return
    send.mutate({ personId: person, kind, firstDay: from, lastDay: to, halfDay: half, note: note.trim() || null }, { onSuccess: onDone })
  }

  return (
    <section className="card" aria-labelledby="enter-title">
      <h2 id="enter-title">{t('requests.enter.title')}</h2>
      <p className="sub">{t('requests.enter.sub')}</p>
      <form className={css.enter} onSubmit={submit}>
        <label className="field">
          <span className="lbl">{t('requests.enter.person')}</span>
          <select className="input" required value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="" disabled>{t('requests.enter.choose')}</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.kind')}</span>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as AbsenceKind)}>
            {absenceKinds.map((k) => <option key={k} value={k}>{t(`absence.kind.${k}`)}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.from')}</span>
          <input className="input num" type="date" required value={from} onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value) }} />
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.to')}</span>
          <input className="input num" type="date" required value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('vacation.form.note')}</span>
          <input className="input" autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className={css.enterEnd}>
          {kind === 'vacation' && (
            <label className="chk">
              <input type="checkbox" checked={half} disabled={!oneDay} onChange={(e) => setHalfDay(e.target.checked)} />
              {t('vacation.form.half')}
            </label>
          )}
          <span className="sub" aria-live="polite">{from && to && to >= from ? (days ? daysText(days) : t('vacation.form.noWorkdays')) : ''}</span>
          <span className="spacer" />
          <button type="submit" className="btn primary" disabled={!ready || days === 0 || send.isPending}>{t('requests.enter.save')}</button>
        </div>
      </form>
    </section>
  )
}
