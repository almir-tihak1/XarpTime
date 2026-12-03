import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDays } from '../../absences/absences'
import { api, type RulesView, type SettingsView } from '../../api/client'
import { useFormProblem } from '../../api/problem'
import { formatDateTime } from '../../i18n/format'
import { parseHours, rulesKey } from '../../rules/rules'
import { useToast } from '../../shell/useToast'
import { addMonths, hm, monthTitle, monthStart } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import css from './SettingsPage.module.css'

const settingsKey = ['settings'] as const

/**
 * The working rules: the hours of a working day, the monthly norm and the vacation days new people get. A change
 * starts on the first day of a month; months already closed keep the rules they were closed with.
 */
export function SettingsPage() {
  const { t } = useTranslation()
  const settings = useQuery({ queryKey: settingsKey, queryFn: api.settings })
  const header = <PageHeader title={t('nav.settings')} intro={t('settings.intro')} />
  if (!settings.data) {
    return (
      <>
        {header}
        {settings.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void settings.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }
  const view = settings.data
  // Newest first: the rules in force are the first that started on or before today.
  const current = view.versions.find((v) => v.validFrom <= view.today) ?? view.versions[view.versions.length - 1]
  const next = [...view.versions].reverse().find((v) => v.validFrom > view.today)
  return (
    <>
      {header}
      <div className={css.kpis}>
        <div>
          <span className="lbl">{t('settings.daily')}</span>
          <b>{hm(current.dailyMinutes)} h</b>
          <small>{t('settings.dailyNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('settings.monthly')}</span>
          <b>{hm(current.monthlyMinutes)} h</b>
          <small>{t('settings.monthlyNote')}</small>
        </div>
        <div>
          <span className="lbl">{t('settings.vacationDays')}</span>
          <b>{formatDays(current.vacationDays)}</b>
          <small>{t('settings.vacationNote')}</small>
        </div>
      </div>
      {next && <p className={css.next}>{t('settings.nextChange', { month: monthTitle(next.validFrom) })}</p>}
      <div className={css.columns}>
        <RulesForm key={view.versions.length} view={view} current={next ?? current} />
        <Versions view={view} current={current} />
      </div>
    </>
  )
}

function useSettingsChange<T>(action: (value: T) => Promise<SettingsView>, done: string) {
  const toast = useToast()
  const problem = useFormProblem('settings')
  const queries = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: (view) => {
      queries.setQueryData(settingsKey, view)
      void queries.invalidateQueries({ queryKey: rulesKey })
      void queries.invalidateQueries({ queryKey: ['time'] })
      void queries.invalidateQueries({ queryKey: ['settlement'] })
      toast(done)
    },
    onError: (error) => {
      toast(problem(error))
      void queries.invalidateQueries({ queryKey: settingsKey })
    },
  })
}

function RulesForm({ view, current }: { view: SettingsView; current: RulesView }) {
  const { t } = useTranslation()
  const toast = useToast()
  const firstMonth = view.firstOpen.slice(0, 7)
  const nextMonth = addMonths(monthStart(view.today), 1).slice(0, 7)
  const [month, setMonth] = useState(nextMonth > firstMonth ? nextMonth : firstMonth)
  const [daily, setDaily] = useState(hm(current.dailyMinutes))
  const [monthly, setMonthly] = useState(hm(current.monthlyMinutes))
  const [vacation, setVacation] = useState(String(current.vacationDays))
  const save = useSettingsChange(api.setRules, t('settings.saved'))
  const replaces = view.versions.some((v) => v.validFrom.slice(0, 7) === month)

  function submit(event: FormEvent) {
    event.preventDefault()
    const dailyMinutes = parseHours(daily)
    const monthlyMinutes = parseHours(monthly)
    const vacationDays = Number(vacation.replace(',', '.'))
    if (!dailyMinutes || !monthlyMinutes) return toast(t('settings.error.badHours'))
    if (Number.isNaN(vacationDays)) return toast(t('settings.error.vacationDays.invalid'))
    save.mutate({ validFrom: `${month}-01`, dailyMinutes, monthlyMinutes, vacationDays })
  }

  return (
    <section className="card" aria-labelledby="rules-title">
      <h2 id="rules-title">{t('settings.change')}</h2>
      <p className="sub">{t('settings.changeSub', { month: monthTitle(view.firstOpen) })}</p>
      <form className={css.form} onSubmit={submit}>
        <label className="field">
          <span className="lbl">{t('settings.validFrom')}</span>
          <input className="input num" type="month" required min={firstMonth} value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('settings.dailyInput')}</span>
          <input className="input num" autoComplete="off" required value={daily} placeholder="7:30" onChange={(e) => setDaily(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('settings.monthlyInput')}</span>
          <input className="input num" autoComplete="off" required value={monthly} placeholder="150:00" onChange={(e) => setMonthly(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">{t('settings.vacationInput')}</span>
          <input className="input num" inputMode="decimal" autoComplete="off" required value={vacation} onChange={(e) => setVacation(e.target.value)} />
        </label>
        <p className={`sub ${css.full}`}>{replaces ? t('settings.replaces', { month: monthTitle(`${month}-01`) }) : t('settings.formNote')}</p>
        <div className={css.formEnd}>
          <button type="submit" className="btn primary" disabled={save.isPending}>{t('settings.save')}</button>
        </div>
      </form>
    </section>
  )
}

function Versions({ view, current }: { view: SettingsView; current: RulesView }) {
  const { t } = useTranslation()
  const [removing, setRemoving] = useState<string | null>(null)
  const remove = useSettingsChange(api.removeRules, t('settings.removed'))
  const first = view.versions[view.versions.length - 1]
  return (
    <section className="card" aria-labelledby="versions-title">
      <h2 id="versions-title">{t('settings.versions')}</h2>
      <p className="sub">{t('settings.versionsSub')}</p>
      <ul className={css.versions}>
        {view.versions.map((v) => {
          const canRemove = v !== first && v.validFrom >= view.firstOpen
          return (
            <li key={v.validFrom} className={v === current ? css.now : undefined}>
              <div className={css.when}>
                <b>{v === first ? t('settings.fromStart') : t('settings.from', { month: monthTitle(v.validFrom) })}</b>
                {v === current && <span className="pill ok">{t('settings.inForce')}</span>}
                {v.validFrom > view.today && <span className="pill req">{t('settings.coming')}</span>}
              </div>
              <span className={css.figures}>
                {t('settings.figures', { daily: hm(v.dailyMinutes), monthly: hm(v.monthlyMinutes), days: formatDays(v.vacationDays) })}
              </span>
              <span className={css.by}>{v.setBy ? t('settings.setBy', { name: v.setBy, when: formatDateTime(v.createdAt) }) : t('settings.agreed')}</span>
              {canRemove && (removing === v.validFrom ? (
                <span className={css.confirm}>
                  <button type="button" className="btn sm primary" disabled={remove.isPending} onClick={() => remove.mutate(v.validFrom, { onSettled: () => setRemoving(null) })}>
                    {t('settings.removeConfirm')}
                  </button>
                  <button type="button" className="btn sm" onClick={() => setRemoving(null)}>{t('settings.cancel')}</button>
                </span>
              ) : (
                <button type="button" className="btn sm ghost" onClick={() => setRemoving(v.validFrom)}>{t('settings.remove')}</button>
              ))}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
