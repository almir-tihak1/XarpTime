import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api, type TaskHit } from '../api/client'
import { useDebounced } from '../hooks/useDebounced'
import { formatCount } from '../i18n/format'
import { timeKeys, useTimeProblem } from '../time/useTime'
import { taskColor, taskNumber } from './taskView'
import css from './TaskPicker.module.css'

type Row =
  | { kind: 'group'; label: string }
  | { kind: 'task'; task: TaskHit; found: boolean }
  | { kind: 'self'; task: TaskHit }
  | { kind: 'free'; number: string }

/**
 * Finds a task to record time on: type a number path (100-12345) or words, or open the tree level by level.
 * Recent tasks come first. An Acme order number that is not in the list can be used anyway.
 * As a report filter (<c>forFilter</c>) any task can be chosen, and a task with tasks under it stands for all of them.
 */
export function TaskPicker({ title, start = '', forFilter = false, onPick, onClose }: {
  title: string
  /** Text to start with, such as the number of the task being changed. */
  start?: string
  forFilter?: boolean
  onPick: (task: TaskHit) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const problemText = useTimeProblem()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [at, setAt] = useState<number | null>(null)
  const [text, setText] = useState(start)
  const [index, setIndex] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const q = useDebounced(text.trim(), 150)

  useEffect(() => {
    dialog.current?.showModal()
    input.current?.setSelectionRange(start.length, start.length)
  }, [start.length])

  const level = useQuery({ queryKey: ['tasks', 'level', at], queryFn: () => api.taskLevel(at), placeholderData: keepPreviousData })
  const recent = useQuery({ queryKey: timeKeys.recent, queryFn: api.recentTasks, enabled: at === null })
  const search = useQuery({
    queryKey: ['tasks', 'search', q, at], queryFn: () => api.searchTasks(q, at), enabled: q.length > 0, placeholderData: keepPreviousData,
  })

  const node = at === null ? null : level.data?.node ?? null
  const crumbs = at === null ? [] : level.data?.crumbs ?? []
  const withSelf = node !== null && (forFilter || node.isBookable)
  const rows: Row[] = []
  if (q) {
    const found = search.data
    if (found?.freeNumber && !forFilter) rows.push({ kind: 'group', label: t('picker.orderNumber') }, { kind: 'free', number: found.freeNumber })
    if (found && found.items.length > 0) {
      rows.push({ kind: 'group', label: node ? t('picker.matchingIn', { name: node.name }) : t('picker.matching') })
      for (const task of found.items) rows.push({ kind: 'task', task, found: true })
    } else if (found && (forFilter || !found.freeNumber)) {
      rows.push({ kind: 'group', label: t('picker.nothing') })
    }
    if (found && found.more > 0) {
      rows.push({ kind: 'group', label: t('picker.more', { n: `${formatCount(found.more)}${found.moreIsAtLeast ? '+' : ''}` }) })
    }
  } else {
    if (at === null && recent.data && recent.data.length > 0) {
      rows.push({ kind: 'group', label: t('picker.recent') })
      for (const task of recent.data) rows.push({ kind: 'task', task, found: true })
    }
    if (withSelf) rows.push({ kind: 'self', task: node })
    const items = level.data?.items ?? []
    if (items.length > 0) {
      const total = items.length + (level.data?.more ?? 0)
      rows.push({ kind: 'group', label: level.data?.isOrderList ? t('picker.orders', { n: formatCount(total) }) : t('picker.tasks') })
      for (const task of items) rows.push({ kind: 'task', task, found: false })
      if (level.data?.more) rows.push({ kind: 'group', label: t('picker.moreOrders', { n: formatCount(level.data.more) }) })
    } else if (level.data && !withSelf) {
      rows.push({ kind: 'group', label: t('picker.empty') })
    }
  }
  const options = rows.filter((row) => row.kind !== 'group')
  const active = Math.min(index, Math.max(0, options.length - 1))
  const optionId = (i: number) => `${listId}-${i}`

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, listId])

  function go(id: number | null) {
    setAt(id)
    setText('')
    setIndex(0)
    setProblem(null)
    input.current?.focus()
  }

  function pick(task: TaskHit) {
    onPick(task)
    dialog.current?.close()
  }

  async function choose(row: Row | undefined, openOnly = false) {
    if (!row || row.kind === 'group') return
    if (row.kind === 'self') return pick(row.task)
    if (row.kind === 'free') {
      try {
        return pick(await api.addOrder(row.number))
      } catch (error) {
        return setProblem(problemText(error))
      }
    }
    const { task, found } = row
    const pickable = forFilter || task.isBookable
    // In search results a task that can be chosen is chosen; elsewhere a task with tasks under it is opened.
    if (task.hasChildren && (openOnly || !found || !pickable)) return go(task.id)
    if (pickable && !openOnly) pick(task)
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    const empty = text === ''
    if ((event.key === 'Backspace' || event.key === 'ArrowLeft') && empty && at !== null) {
      event.preventDefault()
      go(crumbs.length > 1 ? crumbs[crumbs.length - 2].id : null)
    } else if (event.key === 'ArrowDown' && options.length) {
      event.preventDefault()
      setIndex((active + 1) % options.length)
    } else if (event.key === 'ArrowUp' && options.length) {
      event.preventDefault()
      setIndex((active - 1 + options.length) % options.length)
    } else if (event.key === 'ArrowRight' && empty) {
      event.preventDefault()
      void choose(options[active], true)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      void choose(options[active])
    }
  }

  let option = -1
  return (
    <dialog
      ref={dialog} className={css.dialog} aria-labelledby={`${listId}-title`} onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
    >
      <div className={css.head}>
        <div className="lbl" id={`${listId}-title`}>{title}</div>
        {at !== null && (
          <nav className={css.crumbs} aria-label={t('tasks.path')}>
            <button type="button" className={css.back} onClick={() => go(crumbs.length > 1 ? crumbs[crumbs.length - 2].id : null)}>
              ‹ {t('picker.back')}
            </button>
            <button type="button" onClick={() => go(null)}>{t('tasks.all')}</button>
            {crumbs.map((crumb, i) => (
              <span key={crumb.id}>
                <span aria-hidden="true">›</span>
                <button type="button" onClick={() => go(crumb.id)} aria-current={i === crumbs.length - 1 ? 'page' : undefined} title={crumb.name}>
                  {crumb.number ? `${crumb.number} · ${crumb.name}` : crumb.name}
                </button>
              </span>
            ))}
          </nav>
        )}
        <input
          ref={input} className={css.input} value={text} autoFocus autoComplete="off" spellCheck={false}
          placeholder={t('picker.search')} aria-label={t('picker.search')}
          role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={options.length ? optionId(active) : undefined}
          onChange={(event) => { setText(event.target.value); setIndex(0); setProblem(null) }}
          onKeyDown={keyDown}
        />
      </div>
      {problem && <p className={`error ${css.problem}`} role="alert">{problem}</p>}
      <ul id={listId} role="listbox" className={css.list} aria-label={title}>
        {rows.map((row, i) => {
          if (row.kind === 'group') return <li key={`g${i}`} role="presentation" className={css.group}>{row.label}</li>
          option++
          const mine = option
          const common = {
            id: optionId(mine), role: 'option', 'aria-selected': mine === active,
            onClick: () => void choose(row), onMouseMove: () => mine !== active && setIndex(mine),
          } as const
          if (row.kind === 'free') {
            return (
              <li key="free" {...common}>
                <i className={css.dot} style={{ background: 'var(--brand)' }} />
                <span className={css.name}>
                  {t('picker.useOrder')} <b className="num">{row.number}</b>
                  <span className={css.path}>{t('picker.useOrderNote')}</span>
                </span>
              </li>
            )
          }
          if (row.kind === 'self') {
            return (
              <li key="self" {...common}>
                <i className={css.dot} style={{ background: taskColor(row.task.id) }} />
                <span className={css.name}>{t(forFilter ? 'picker.everything' : 'picker.self', { name: row.task.name })}</span>
                <span className={css.number}>{row.task.number}</span>
              </li>
            )
          }
          const { task, found } = row
          const pickable = forFilter || task.isBookable
          const dimmed = !pickable && !task.hasChildren
          return (
            <li key={task.id} {...common} className={dimmed ? css.dimmed : undefined} aria-disabled={dimmed || undefined}>
              <i className={css.dot} style={{ background: task.path ? taskColor(task.id) : 'var(--brand)' }} />
              <span className={css.name}>
                {task.name}
                {found && task.path && <span className={css.path}>{task.path}</span>}
              </span>
              <span className={css.number}>{found ? taskNumber(task) : task.number}</span>
              {task.hasChildren && (found && pickable ? (
                <button
                  type="button" className={css.open} aria-label={t('tasks.openNamed', { name: task.name })}
                  onClick={(event) => { event.stopPropagation(); go(task.id) }}
                >›</button>
              ) : <span className={css.chevron} aria-hidden="true">›</span>)}
            </li>
          )
        })}
      </ul>
      <div className={css.foot}><span>{t('picker.keys')}</span></div>
    </dialog>
  )
}
