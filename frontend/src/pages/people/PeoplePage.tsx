import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { formatDays } from '../../absences/absences'
import { api, type BalanceAccount, type PersonRow, type PersonView, type UserRole } from '../../api/client'
import { useFormProblem } from '../../api/problem'
import { formatDateTime } from '../../i18n/format'
import { parseHours, useRules } from '../../rules/rules'
import { signedHm, tone } from '../../settlement/settlement'
import { useToast } from '../../shell/useToast'
import { addDays, companyClock, dateWithYear, hm } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import css from './PeoplePage.module.css'

const peopleKeys = {
  all: ['people'] as const,
  one: (id: string) => ['people', id] as const,
}

/**
 * People, for admins: who may use the app, their role and employment, the opening balance and corrections of the
 * accounts. Nobody is deleted: someone who leaves gets a last day and is switched off.
 */
export function PeoplePage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const id = params.get('id')
  const [adding, setAdding] = useState(false)

  if (id) return <PersonPage id={id} />

  return (
    <>
      <PageHeader title={t('nav.people')} intro={t('people.intro')}>
        <span className="spacer" />
        <button type="button" className="btn primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          {adding ? t('people.cancel') : `+ ${t('people.add')}`}
        </button>
      </PageHeader>
      {adding && <AddPerson onAdded={(person) => { setAdding(false); setParams({ id: person.id }) }} />}
      <PeopleList />
    </>
  )
}

function PeopleList() {
  const { t } = useTranslation()
  const list = useQuery({ queryKey: peopleKeys.all, queryFn: api.people })
  if (!list.data) {
    return list.isError
      ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void list.refetch() }} />
      : <MessagePage text={t('loading')} />
  }
  return (
    <section className="card" aria-labelledby="people-title">
      <h2 id="people-title">{t('people.list', { count: list.data.length })}</h2>
      <div className={css.tableWrap}>
        <table className={css.table}>
          <thead>
            <tr>
              <th>{t('people.name')}</th>
              <th>{t('people.role')}</th>
              <th>{t('people.employed')}</th>
              <th className={css.number}>{t('people.hours')}</th>
              <th className={css.number}>{t('people.days')}</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((person) => <Row key={person.id} person={person} />)}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Row({ person }: { person: PersonRow }) {
  const { t } = useTranslation()
  return (
    <tr className={person.isActive ? undefined : css.inactive}>
      <th scope="row">
        <Link className={css.nameLink} to={`/people?id=${person.id}`}>{person.name}</Link>
        {person.isMe && <span className={css.me}> · {t('people.you')}</span>}
        <span className={css.sub}>{person.email}</span>
      </th>
      <td>
        <span className={`pill ${person.role === 'admin' ? 'go' : 'ex'}`}>{t(`role.${person.role}`)}</span>
        {!person.isActive && <span className="pill no"> {t('people.inactive')}</span>}
      </td>
      <td className="num">
        {dateWithYear(person.employedFrom)}
        {person.employedTo && <> – {dateWithYear(person.employedTo)}</>}
      </td>
      <td className={`num ${css.number}`} style={{ color: tone(person.hours) }}>{signedHm(person.hours)}</td>
      <td className={`num ${css.number}`} style={{ color: person.daysLeft < 0 ? 'var(--danger)' : undefined }}>{formatDays(person.daysLeft)}</td>
    </tr>
  )
}

/** Hours for an input: 12:30, or −3:00 below zero; empty for nothing. */
const hoursInput = (minutes: number) => (minutes === 0 ? '' : hm(minutes))

function AddPerson({ onAdded }: { onAdded: (person: PersonView) => void }) {
  const { t } = useTranslation()
  const toast = useToast()
  const problem = useFormProblem('people')
  const queries = useQueryClient()
  const rules = useRules().data
  const [today] = useState(() => companyClock(Date.now()).date)
  const [form, setForm] = useState({
    name: '', email: '', role: 'employee' as UserRole, employedFrom: today, employedTo: '', language: 'bs',
    vacationDays: '', openingDate: '', openingHours: '', openingDays: '',
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const add = useMutation({
    mutationFn: api.addPerson,
    onSuccess: (person) => {
      toast(t('people.added', { name: person.name }))
      void queries.invalidateQueries({ queryKey: peopleKeys.all })
      void queries.invalidateQueries({ queryKey: ['users'] })
      onAdded(person)
    },
    onError: (error) => toast(problem(error)),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    const minutes = form.openingHours.trim() ? parseHours(form.openingHours, true) : 0
    if (minutes === null) return toast(t('people.error.badHours'))
    const days = form.openingDays.trim() ? Number(form.openingDays.replace(',', '.')) : 0
    if (Number.isNaN(days)) return toast(t('people.error.badDays'))
    const vacation = form.vacationDays.trim() ? Number(form.vacationDays.replace(',', '.')) : rules?.now.vacationDays ?? 25
    add.mutate({
      name: form.name, email: form.email, role: form.role, employedFrom: form.employedFrom, employedTo: form.employedTo || null,
      vacationDaysPerYear: vacation, language: form.language, openingDate: form.openingDate || null, openingMinutes: minutes, openingDays: days,
    })
  }

  return (
    <section className="card" aria-labelledby="add-title">
      <h2 id="add-title">{t('people.addTitle')}</h2>
      <p className="sub">{t('people.addSub')}</p>
      <form className={css.form} onSubmit={submit}>
        <label className="field">
          <span className="lbl">{t('people.name')}</span>
          <input className="input" required maxLength={120} autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.email')}</span>
          <input className="input" type="email" required maxLength={254} autoComplete="off" value={form.email} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.role')}</span>
          <select className="input" value={form.role} onChange={(e) => set({ role: e.target.value as UserRole })}>
            <option value="employee">{t('role.employee')}</option>
            <option value="admin">{t('role.admin')}</option>
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('people.language')}</span>
          <select className="input" value={form.language} onChange={(e) => set({ language: e.target.value })}>
            <option value="bs">{t('people.languages.bs')}</option>
            <option value="en">{t('people.languages.en')}</option>
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('people.employedFrom')}</span>
          <input className="input num" type="date" required value={form.employedFrom} onChange={(e) => set({ employedFrom: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.vacationDays')}</span>
          <input
            className="input num" inputMode="decimal" autoComplete="off" value={form.vacationDays}
            placeholder={String(rules?.now.vacationDays ?? 25)} onChange={(e) => set({ vacationDays: e.target.value })}
          />
        </label>
        <fieldset className={css.opening}>
          <legend>{t('people.opening.title')}</legend>
          <p className="sub">{t('people.opening.addHint')}</p>
          <div className={css.form}>
            <label className="field">
              <span className="lbl">{t('people.opening.date')}</span>
              <input className="input num" type="date" value={form.openingDate} onChange={(e) => set({ openingDate: e.target.value })} />
            </label>
            <label className="field">
              <span className="lbl">{t('people.opening.hours')}</span>
              <input className="input num" autoComplete="off" placeholder="0:00" value={form.openingHours} onChange={(e) => set({ openingHours: e.target.value })} />
            </label>
            <label className="field">
              <span className="lbl">{t('people.opening.days')}</span>
              <input className="input num" inputMode="decimal" autoComplete="off" placeholder="0" value={form.openingDays} onChange={(e) => set({ openingDays: e.target.value })} />
            </label>
          </div>
        </fieldset>
        <div className={css.formEnd}>
          <button type="submit" className="btn primary" disabled={add.isPending}>{t('people.addSave')}</button>
        </div>
      </form>
    </section>
  )
}

function PersonPage({ id }: { id: string }) {
  const { t } = useTranslation()
  const person = useQuery({ queryKey: peopleKeys.one(id), queryFn: () => api.person(id) })
  const back = <Link className="btn sm ghost" to="/people">← {t('people.back')}</Link>

  if (!person.data) {
    return (
      <>
        <PageHeader title={t('nav.people')}>{back}</PageHeader>
        {person.isError
          ? <MessagePage text={t('people.error.gone')} action={{ label: t('error.retry'), run: () => void person.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }
  const p = person.data
  return (
    <>
      <PageHeader title={p.name} intro={p.email}>
        <span className="spacer" />
        {back}
      </PageHeader>
      <div className={css.kpis}>
        <div>
          <span className="lbl">{t('people.hours')}</span>
          <b style={{ color: tone(p.hours) }}>{signedHm(p.hours)} h</b>
          <small>{t('people.hoursNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('people.days')}</span>
          <b style={{ color: p.daysLeft < 0 ? 'var(--danger)' : undefined }}>{formatDays(p.daysLeft)}</b>
          <small>{t('people.daysNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('people.countedFrom')}</span>
          <b>{dateWithYear(p.countedFrom)}</b>
          <small>{p.openingDate ? t('people.countedOpening') : t('people.countedEmployed')}</small>
        </div>
        <div>
          <span className="lbl">{t('people.closedThrough')}</span>
          <b>{p.closedThrough ? dateWithYear(p.closedThrough) : '—'}</b>
          <small>{p.hasSignedIn ? t('people.signedIn') : t('people.notSignedIn')}</small>
        </div>
      </div>
      <div className={css.columns}>
        <Details key={`details-${p.version}`} person={p} />
        <div className={css.stack}>
          <Opening key={`opening-${p.version}`} person={p} />
          <Correction key={`correction-${p.lines.length}`} person={p} />
        </div>
      </div>
      <Lines person={p} />
    </>
  )
}

/** Saves a change to the person and shows the answer, which is the person as they are now. */
function usePersonChange<T>(id: string, action: (value: T) => Promise<PersonView>, done: string) {
  const toast = useToast()
  const problem = useFormProblem('people')
  const queries = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: (person) => {
      queries.setQueryData(peopleKeys.one(id), person)
      void queries.invalidateQueries({ queryKey: peopleKeys.all })
      void queries.invalidateQueries({ queryKey: ['users'] })
      toast(done)
    },
    onError: (error) => {
      toast(problem(error))
      void queries.invalidateQueries({ queryKey: peopleKeys.one(id) })
    },
  })
}

function Details({ person }: { person: PersonView }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    name: person.name, email: person.email, role: person.role, isActive: person.isActive, language: person.language,
    employedFrom: person.employedFrom, employedTo: person.employedTo ?? '', vacationDays: String(person.vacationDaysPerYear),
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = usePersonChange(person.id, (change: Parameters<typeof api.changePerson>[1]) => api.changePerson(person.id, change), t('people.saved'))

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate({
      name: form.name, email: form.email, role: form.role, isActive: form.isActive, language: form.language,
      employedFrom: form.employedFrom, employedTo: form.employedTo || null,
      vacationDaysPerYear: Number(form.vacationDays.replace(',', '.')), version: person.version,
    })
  }

  return (
    <section className="card" aria-labelledby="details-title">
      <h2 id="details-title">{t('people.details')}</h2>
      <form className={css.form} onSubmit={submit}>
        <label className="field">
          <span className="lbl">{t('people.name')}</span>
          <input className="input" required maxLength={120} autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.email')}</span>
          <input className="input" type="email" required maxLength={254} autoComplete="off" value={form.email} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.role')}</span>
          <select className="input" value={form.role} disabled={person.isMe} onChange={(e) => set({ role: e.target.value as UserRole })}>
            <option value="employee">{t('role.employee')}</option>
            <option value="admin">{t('role.admin')}</option>
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('people.language')}</span>
          <select className="input" value={form.language} onChange={(e) => set({ language: e.target.value })}>
            <option value="bs">{t('people.languages.bs')}</option>
            <option value="en">{t('people.languages.en')}</option>
          </select>
        </label>
        <label className="field">
          <span className="lbl">{t('people.employedFrom')}</span>
          <input className="input num" type="date" required value={form.employedFrom} onChange={(e) => set({ employedFrom: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.employedTo')}</span>
          <input className="input num" type="date" value={form.employedTo} min={form.employedFrom} onChange={(e) => set({ employedTo: e.target.value })} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.vacationDays')}</span>
          <input className="input num" inputMode="decimal" required autoComplete="off" value={form.vacationDays} onChange={(e) => set({ vacationDays: e.target.value })} />
        </label>
        <label className={`chk ${css.active}`}>
          <input type="checkbox" checked={form.isActive} disabled={person.isMe} onChange={(e) => set({ isActive: e.target.checked })} />
          {t('people.active')}
        </label>
        <p className={`sub ${css.full}`}>{person.isMe ? t('people.selfNote') : t('people.detailsNote')}</p>
        <div className={css.formEnd}>
          <button type="submit" className="btn primary" disabled={save.isPending}>{t('people.save')}</button>
        </div>
      </form>
    </section>
  )
}

function Opening({ person }: { person: PersonView }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [date, setDate] = useState(person.openingDate ?? '')
  const [hours, setHours] = useState(hoursInput(person.openingMinutes))
  const [days, setDays] = useState(person.openingDays ? String(person.openingDays) : '')
  const [reason, setReason] = useState('')
  const save = usePersonChange(person.id, (opening: Parameters<typeof api.setOpening>[1]) => api.setOpening(person.id, opening), t('people.opening.saved'))

  function submit(event: FormEvent) {
    event.preventDefault()
    const minutes = hours.trim() ? parseHours(hours, true) : 0
    if (minutes === null) return toast(t('people.error.badHours'))
    const dayCount = days.trim() ? Number(days.replace(',', '.')) : 0
    if (Number.isNaN(dayCount)) return toast(t('people.error.badDays'))
    save.mutate({ date: date || null, minutes, days: dayCount, version: person.version, reason: reason.trim() || null })
  }

  return (
    <section className="card" aria-labelledby="opening-title">
      <h2 id="opening-title">{t('people.opening.title')}</h2>
      <p className="sub">{t('people.opening.sub')}</p>
      <form className={css.form} onSubmit={submit}>
        <label className="field">
          <span className="lbl">{t('people.opening.date')}</span>
          <input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.opening.hours')}</span>
          <input className="input num" autoComplete="off" placeholder="0:00" value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.opening.days')}</span>
          <input className="input num" inputMode="decimal" autoComplete="off" placeholder="0" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('people.reasonOptional')}</span>
          <input className="input" autoComplete="off" maxLength={500} value={reason} placeholder={t('people.opening.reasonPlaceholder')} onChange={(e) => setReason(e.target.value)} />
        </label>
        <p className={`sub ${css.full}`}>{t('people.opening.note')}</p>
        <div className={css.formEnd}>
          <button type="submit" className="btn primary" disabled={save.isPending}>{t('people.opening.save')}</button>
        </div>
      </form>
    </section>
  )
}

function Correction({ person }: { person: PersonView }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [today] = useState(() => companyClock(Date.now()).date)
  const [account, setAccount] = useState<BalanceAccount>('minutes')
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const save = usePersonChange(person.id, (correction: Parameters<typeof api.correct>[1]) => api.correct(person.id, correction), t('people.correction.saved'))

  function submit(event: FormEvent) {
    event.preventDefault()
    const value = account === 'minutes' ? parseHours(amount, true) : Number(amount.replace(',', '.').replace('−', '-'))
    if (value === null || Number.isNaN(value) || value === 0) return toast(t(account === 'minutes' ? 'people.error.badHours' : 'people.error.badDays'))
    save.mutate({ account, date, amount: value, reason: reason.trim() })
  }

  return (
    <section className="card" aria-labelledby="correction-title">
      <h2 id="correction-title">{t('people.correction.title')}</h2>
      <p className="sub">{t('people.correction.sub')}</p>
      <form className={css.form} onSubmit={submit}>
        <div className={`seg ${css.full}`} role="group" aria-label={t('people.correction.account')}>
          <button type="button" aria-pressed={account === 'minutes'} onClick={() => setAccount('minutes')}>{t('people.correction.hours')}</button>
          <button type="button" aria-pressed={account === 'days'} onClick={() => setAccount('days')}>{t('people.correction.days')}</button>
        </div>
        <label className="field">
          <span className="lbl">{t('people.correction.date')}</span>
          <input
            className="input num" type="date" required value={date} max={today}
            min={person.closedThrough && addDays(person.closedThrough, 1) > person.countedFrom ? addDays(person.closedThrough, 1) : person.countedFrom}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="lbl">{account === 'minutes' ? t('people.correction.amountHours') : t('people.correction.amountDays')}</span>
          <input
            className="input num" autoComplete="off" required value={amount} placeholder={account === 'minutes' ? '-2:00' : '1'}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label className={`field ${css.full}`}>
          <span className="lbl">{t('people.correction.reason')}</span>
          <input className="input" autoComplete="off" required maxLength={500} value={reason} placeholder={t('people.correction.reasonPlaceholder')} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className={css.formEnd}>
          <button type="submit" className="btn primary" disabled={save.isPending}>{t('people.correction.save')}</button>
        </div>
      </form>
    </section>
  )
}

/** The lines on both accounts, newest first. The balance is their sum. */
function Lines({ person }: { person: PersonView }) {
  const { t, i18n } = useTranslation()
  const [account, setAccount] = useState<BalanceAccount>('minutes')
  const lines = person.lines.filter((l) => l.account === account)
  const note = (text: string | null) => (text && i18n.exists(`people.lines.notes.${text}`) ? t(`people.lines.notes.${text}`) : text)
  return (
    <section className="card" aria-labelledby="lines-title">
      <div className={css.cardHead}>
        <div>
          <h2 id="lines-title">{t('people.lines.title')}</h2>
          <p className="sub">{t('people.lines.sub')}</p>
        </div>
        <span className="spacer" />
        <div className="seg" role="group" aria-label={t('people.correction.account')}>
          <button type="button" aria-pressed={account === 'minutes'} onClick={() => setAccount('minutes')}>{t('people.correction.hours')}</button>
          <button type="button" aria-pressed={account === 'days'} onClick={() => setAccount('days')}>{t('people.correction.days')}</button>
        </div>
      </div>
      {lines.length === 0 ? <p className="empty">{t('people.lines.empty')}</p> : (
        <div className={css.tableWrap}>
          <table className={css.table}>
            <thead>
              <tr>
                <th>{t('people.lines.date')}</th>
                <th>{t('people.lines.kind')}</th>
                <th className={css.number}>{t('people.lines.amount')}</th>
                <th>{t('people.lines.note')}</th>
                <th>{t('people.lines.by')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className="num">{dateWithYear(line.date)}</td>
                  <td>{t(`people.lines.kinds.${line.kind}`)}</td>
                  <td className={`num ${css.number}`} style={{ color: account === 'minutes' ? tone(line.amount) : line.amount < 0 ? 'var(--danger)' : undefined }}>
                    {account === 'minutes' ? signedHm(line.amount) : `${line.amount > 0 ? '+' : ''}${formatDays(line.amount)}`}
                  </td>
                  <td className={css.noteCell}>{note(line.note) ?? '—'}</td>
                  <td className={css.by}>{line.createdBy ?? t('people.lines.app')}<span className={css.sub}>{formatDateTime(line.createdAt)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
