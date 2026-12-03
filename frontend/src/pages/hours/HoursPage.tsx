import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { api, type Progress, type TaskHit, type TimerState } from '../../api/client'
import { useToast } from '../../shell/useToast'
import { TaskPicker } from '../../tasks/TaskPicker'
import { at, companyClock, hm, longDay, monthName } from '../../time/time'
import { useNow, useTimeAction, useTimerState } from '../../time/useTime'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { Tracker } from './Tracker'
import { Week } from './Week'
import css from './HoursPage.module.css'

/** Opens the task picker; <c>done</c> gets the chosen task. */
export type Pick = (request: { title: string; start?: string; done: (task: TaskHit) => void }) => void

/** Ten minutes without mouse or keys while the timer runs: the person is asked whether that time counts. */
const idleAfter = 10 * 60_000

export function HoursPage() {
  const { t } = useTranslation()
  const state = useTimerState()
  const now = useNow(state.data, state.dataUpdatedAt)
  const [picking, setPicking] = useState<Parameters<Pick>[0] | null>(null)
  const pick: Pick = (request) => setPicking(request)
  const running = state.data?.running ?? null
  const pause = state.data?.break ?? null
  // ?day=2026-12-01 opens that day, as the Validations page does to fix a problem.
  const [params] = useSearchParams()
  const asked = params.get('day') ?? ''
  const askedDay = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : undefined

  // Ctrl+K (or Cmd+K) opens the task picker, as the task field does.
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        document.getElementById('tracker-task')?.click()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  if (!state.data) {
    return (
      <>
        <PageHeader title={t('nav.hours')} />
        {state.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void state.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }
  const clock = companyClock(now)

  return (
    <>
      <PageHeader title={t('nav.hours')} intro={`${longDay(clock.date)} · ${clock.time}`}>
        <span className="spacer" />
        <button type="button" className="btn sm" onClick={() => document.getElementById('tracker-task')?.click()}>
          {t('hours.searchTasks')} <span className={css.keyHint}>Ctrl K</span>
        </button>
      </PageHeader>
      <IdleNotice state={state.data} offset={Date.parse(state.data.now) - state.dataUpdatedAt} />
      <Tracker key={running?.id ?? pause?.id ?? 'idle'} state={state.data} now={now} pick={pick} />
      <div className={css.totals}>
        <Tile label={t('hours.today')} progress={state.data.day} extra={liveMinutes(state.data, now)} />
        <Tile label={t('hours.thisWeek')} progress={state.data.week} extra={liveMinutes(state.data, now)} />
        <Tile label={monthName(state.data.today)} progress={state.data.month} extra={liveMinutes(state.data, now)} />
      </div>
      <Week key={askedDay ?? 'today'} now={now} running={!!running} pick={pick} start={askedDay} />
      {picking && (
        <TaskPicker title={picking.title} start={picking.start} onPick={picking.done} onClose={() => setPicking(null)} />
      )}
    </>
  )
}

/** Minutes the running timer added since the state was loaded. */
function liveMinutes(state: TimerState, now: number) {
  return state.running ? Math.max(0, Math.floor((now - Date.parse(state.now)) / 60_000)) : 0
}

/** Worked time plus recognized sick and paid leave, against the norm. */
function Tile({ label, progress, extra }: { label: string; progress: Progress; extra: number }) {
  const { t } = useTranslation()
  const counted = progress.worked + progress.recognized + extra
  const left = progress.target - counted
  return (
    <div>
      <span className="lbl">{label}</span>
      <div className={css.value}><b>{hm(counted)}</b><span>{t('hours.of', { target: hm(progress.target) })}</span></div>
      <span className={css.bar}>
        <i style={{ width: `${progress.target ? Math.min(100, (counted / progress.target) * 100) : 0}%`, background: progress.target && left <= 0 ? 'var(--brand)' : undefined }} />
      </span>
      <small>
        {!progress.target ? t('hours.noTarget') : left > 0 ? t('hours.toGo', { time: hm(left) }) : t('hours.over', { time: hm(-left) })}
        {progress.recognized > 0 && ` · ${t('hours.recognized', { time: hm(progress.recognized) })}`}
      </small>
    </div>
  )
}

/** Asks whether time away from the computer counts, after ten minutes without activity while the timer ran. */
function IdleNotice({ state, offset }: { state: TimerState; /** Server clock minus this computer's clock. */ offset: number }) {
  const { t } = useTranslation()
  const toast = useToast()
  const lastActive = useRef(0)
  const [away, setAway] = useState<{ from: number; to: number } | null>(null)
  const running = state.running
  const isRunning = !!running
  const run = useTimeAction((work: () => Promise<unknown>) => work())

  useEffect(() => {
    lastActive.current = Date.now()
    function active() {
      const moment = Date.now()
      if (isRunning && moment - lastActive.current > idleAfter) setAway({ from: lastActive.current, to: moment })
      lastActive.current = moment
    }
    const events = ['pointermove', 'keydown', 'pointerdown', 'scroll'] as const
    for (const name of events) addEventListener(name, active, { passive: true })
    document.addEventListener('visibilitychange', active)
    return () => {
      for (const name of events) removeEventListener(name, active)
      document.removeEventListener('visibilitychange', active)
    }
  }, [isRunning])

  if (!away || !running) return null
  const from = companyClock(away.from + offset)
  const to = companyClock(away.to + offset)

  function removeAway() {
    if (!running?.task) return setAway(null)
    const task = running.task
    const note = running.note
    run.mutate(async () => {
      await api.stop(at(from.date, from.time))
      return api.start({ taskId: task.id, note, start: at(to.date, to.time) })
    }, { onSuccess: () => { setAway(null); toast(t('hours.idle.removed')) } })
  }

  return (
    <div className={css.notice} role="alert">
      <p>{t('hours.idle.text', { time: hm(Math.round((away.to - away.from) / 60_000)), from: from.time })}</p>
      <button type="button" className="btn sm" onClick={() => setAway(null)}>{t('hours.idle.keep')}</button>
      <button type="button" className="btn sm" onClick={removeAway} disabled={run.isPending || !running.task}>{t('hours.idle.remove')}</button>
    </div>
  )
}
