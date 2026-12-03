import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, type TaskHit, type TimerState } from '../../api/client'
import { useToast } from '../../shell/useToast'
import { taskColor, taskFullName, taskNumber } from '../../tasks/taskView'
import { loadSelectedTask, saveSelectedTask } from '../../time/selectedTask'
import { at, companyClock, dateOf, endAt, hms, parseTime, shortDate, timeOf } from '../../time/time'
import { Cup } from './Cup'
import { useTimeAction } from '../../time/useTime'
import type { Pick } from './HoursPage'
import css from './HoursPage.module.css'

/**
 * Start, stop, switch and break. Start and End follow the clock until a time is typed ("pinned");
 * "Back to now" lets them follow it again. With both typed and no timer running, the time is added as an entry.
 */
export function Tracker({ state, now, pick }: { state: TimerState; now: number; pick: Pick }) {
  const { t } = useTranslation()
  const toast = useToast()
  const run = useTimeAction((work: () => Promise<unknown>) => work())
  const running = state.running
  const pause = state.break
  const clock = companyClock(now)

  const [selected, setSelected] = useState<TaskHit | null>(loadSelectedTask)
  const [note, setNote] = useState(running?.note ?? pause?.note ?? '')
  const [date, setDate] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)

  // A timer started elsewhere, or a new one, brings its own note.
  const runningId = running?.id
  const runningNote = running?.note ?? ''
  const [noteOf, setNoteOf] = useState(runningId)
  if (noteOf !== runningId) {
    setNoteOf(runningId)
    setNote(runningNote)
  }

  // The note of a running timer is saved shortly after typing stops.
  useEffect(() => {
    if (!runningId || note === runningNote) return
    const timer = setTimeout(() => { void api.changeRunning({ note, taskId: null, start: null }).catch(() => toast(t('hours.error.failed'))) }, 700)
    return () => clearTimeout(timer)
  }, [note, runningId, runningNote, t, toast])

  const startPinned = start !== null
  const endPinned = end !== null && end !== ''
  const shownDate = date ?? (running ? dateOf(running.start) : clock.date)
  const shownStart = start ?? (running ? timeOf(running.start) : clock.time)
  const shownEnd = end ?? (running ? clock.time : '')
  const followsNow = running ? endPinned : startPinned || endPinned || date !== null
  const task = running?.task ?? pause?.task ?? selected

  function reset() {
    setDate(null)
    setStart(null)
    setEnd(null)
  }

  function choose(task: TaskHit) {
    setSelected(task)
    saveSelectedTask(task)
  }

  const chooseTask = () => pick({
    title: running ? t('hours.picker.changeRunning') : t('hours.picker.choose'),
    start: task?.numberPath.includes('-') ? task.numberPath : '',
    done: (chosen) => {
      choose(chosen)
      if (running) run.mutate(() => api.changeRunning({ taskId: chosen.id, note: null, start: null }), { onSuccess: () => toast(t('hours.toast.taskChanged')) })
    },
  })

  /** The typed end of the running timer, or null for now. False when the typed time is wrong. */
  function typedEnd(): string | null | false {
    if (!endPinned || !running) return null
    const time = parseTime(end ?? '')
    const moment = time && endAt(dateOf(running.start), timeOf(running.start), time, dateOf(running.start) < clock.date)
    if (!moment) toast(t('hours.error.endBeforeStart'))
    return moment || false
  }

  function main() {
    if (pause) return run.mutate(() => api.resume(), { onSuccess: () => toast(t('hours.toast.back')) })
    if (running) {
      if (!running.task) {
        toast(t('hours.chooseFirst'))
        return chooseTask()
      }
      const stopAt = typedEnd()
      if (stopAt === false) return
      return run.mutate(() => api.stop(stopAt), { onSuccess: () => { reset(); setNote(''); toast(t('hours.toast.stopped')) } })
    }
    const startTime = parseTime(shownStart)
    if (!startTime) return toast(t('hours.error.badTime'))
    if (startPinned && endPinned) {
      const endTime = parseTime(end ?? '')
      const until = endTime && endAt(shownDate, startTime, endTime, false)
      if (!until) return toast(t('hours.error.endBeforeStart'))
      if (!selected) {
        toast(t('hours.chooseFirst'))
        return chooseTask()
      }
      return run.mutate(() => api.addEntry({ taskId: selected.id, note: note || null, start: at(shownDate, startTime), end: until }), {
        onSuccess: () => { reset(); setNote(''); toast(t('hours.toast.added')) },
      })
    }
    const from = startPinned || date !== null ? at(shownDate, startTime) : null
    run.mutate(() => api.start({ taskId: selected?.id ?? null, note: note || null, start: from }), {
      onSuccess: () => { reset(); if (!selected) toast(t('hours.toast.startedWithoutTask')) },
    })
  }

  function switchTask() {
    if (running && !running.task) {
      toast(t('hours.chooseFirst'))
      return chooseTask()
    }
    pick({
      title: t('hours.picker.switch'),
      done: (next) => {
        choose(next)
        if (running || pause) {
          const switchAt = running ? typedEnd() : null
          if (switchAt === false) return
          return run.mutate(() => api.switchTask(next.id, null, switchAt), { onSuccess: () => { reset(); setNote(''); toast(t('hours.toast.switched')) } })
        }
        // Not running, with a start and an end typed: that time is added, and the next task starts at its end.
        const startTime = parseTime(shownStart)
        const endTime = parseTime(end ?? '')
        const until = startTime && endTime && endAt(shownDate, startTime, endTime, false)
        if (!startTime || !until || !selected) return toast(t('hours.error.endBeforeStart'))
        run.mutate(async () => {
          await api.addEntry({ taskId: selected.id, note: note || null, start: at(shownDate, startTime), end: until })
          return api.start({ taskId: next.id, note: null, start: until })
        }, { onSuccess: () => { reset(); setNote(''); toast(t('hours.toast.switched')) } })
      },
    })
  }

  function takeBreak() {
    if (pause) return run.mutate(() => api.endBreak(), { onSuccess: () => toast(t('hours.toast.breakEnded')) })
    if (running && !running.task) {
      toast(t('hours.chooseFirst'))
      return chooseTask()
    }
    const breakAt = typedEnd()
    if (breakAt === false) return
    run.mutate(() => api.takeBreak(breakAt), { onSuccess: () => { reset(); toast(t('hours.toast.break')) } })
  }

  /** The running timer's start or date changed by hand. */
  function moveStart(newDate: string, newTime: string) {
    if (!running) return
    const time = parseTime(newTime)
    if (!time) return toast(t('hours.error.badTime'))
    const moved = at(newDate, time)
    if (moved === running.start) return reset()
    run.mutate(() => api.changeRunning({ start: moved, taskId: null, note: null }), {
      onSuccess: () => { reset(); toast(t('hours.toast.startMoved')) }, onError: reset,
    })
  }

  const otherDay = shownDate !== clock.date
  const since = (local: string) => (dateOf(local) === clock.date ? timeOf(local) : `${shortDate(dateOf(local))} ${timeOf(local)}`)
  const stateClass = pause ? css.onBreak : running ? css.running : ''
  const elapsed = pause ? now - Date.parse(pause.startedAt) : running ? now - Date.parse(running.startedAt) : 0
  const live = <i className={css.liveDot} title={t('hours.followsClock')} />

  return (
    <section className={`${css.tracker} ${stateClass}`} aria-label={t('hours.tracker')}>
      <div className="field">
        <span className="lbl">{t('hours.task')}</span>
        <button id="tracker-task" type="button" className={`input ${css.picker}`} onClick={chooseTask} disabled={!!pause}>
          <i className={css.dot} style={{ background: task ? taskColor(task.id) : 'var(--line-strong)' }} />
          <span className={css.pickerText} title={task ? taskFullName(task) : undefined}>
            {task ? taskFullName(task) : running ? t('hours.chooseRunning') : t('hours.choose')}
          </span>
          {task && <span className={css.pickerNumber}>{taskNumber(task)}</span>}
        </button>
      </div>
      <div className="field">
        <label className="lbl" htmlFor="tracker-note">{t('hours.note')}</label>
        <input
          id="tracker-note" className="input" autoComplete="off" maxLength={500} value={note} disabled={!!pause}
          placeholder={t('hours.notePlaceholder')} onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <div className={css.bottom}>
        <div className={css.times}>
          <label className={css.timeField}>
            <span className="lbl">{t('hours.date')}{otherDay && <span className="pill req">{shortDate(shownDate)}</span>}</span>
            <input
              className={`input num ${css.date}`} type="date" value={shownDate} max={clock.date} disabled={!!pause}
              onChange={(event) => {
                const value = event.target.value
                if (!value) return
                if (running) moveStart(value, timeOf(running.start))
                else { setDate(value); if (value !== clock.date && start === null) setStart(shownStart) }
              }}
            />
          </label>
          <label className={css.timeField}>
            <span className="lbl">{t('hours.start')}{!running && !pause && !startPinned && !otherDay && live}</span>
            <input
              className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM"
              value={shownStart} disabled={!!pause}
              onChange={(event) => setStart(event.target.value)}
              onBlur={() => { if (running && start !== null) moveStart(shownDate, start) }}
              onKeyDown={(event) => { if (event.key === 'Enter' && running && start !== null) moveStart(shownDate, start) }}
            />
          </label>
          <label className={css.timeField}>
            <span className="lbl">{t('hours.end')}{running && !endPinned && live}</span>
            <input
              className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM"
              value={shownEnd} disabled={!!pause} onChange={(event) => setEnd(event.target.value)}
            />
          </label>
          {followsNow && !pause && <button type="button" className="btn sm ghost" onClick={reset}>{t('hours.backToNow')}</button>}
        </div>
        <div className={css.clock}>
          <span className="lbl">
            {pause ? t('hours.onBreakSince', { time: since(pause.start) })
              : running ? t('hours.runningSince', { time: since(running.start) })
              : startPinned && !endPinned ? t('hours.startsFrom', { time: shownStart })
              : t('hours.ready')}
          </span>
          <div className={css.elapsed} role="timer">{hms(elapsed)}</div>
        </div>
        <div className={css.actions}>
          <button type="button" className={`btn primary ${running && !pause ? css.stop : ''}`} onClick={main} disabled={run.isPending}>
            {pause ? `▶ ${t('hours.backToWork')}` : running ? `■ ${t('hours.stop')}` : startPinned && endPinned ? `+ ${t('hours.addEntry')}` : `▶ ${t('hours.startButton')}`}
          </button>
          <button
            type="button" className="btn" onClick={switchTask} title={t('hours.switchHint')}
            disabled={run.isPending || !(running || pause || (startPinned && endPinned && selected))}
          >
            ⇄ {t('hours.switch')}
          </button>
          {(running || pause) && (
            <button
              type="button" className={`btn ${css.iconButton}`} onClick={takeBreak} disabled={run.isPending} aria-pressed={!!pause}
              aria-label={pause ? t('hours.endBreak') : t('hours.takeBreak')} title={pause ? t('hours.endBreak') : t('hours.takeBreak')}
            >
              <Cup />
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

