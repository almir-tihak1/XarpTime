import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { formatDays } from '../../absences/absences'
import { api, type HistoryRow } from '../../api/client'
import { formatDateTime } from '../../i18n/format'
import { dateWithYear, hm, monthTitle, shortDate } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { Pager } from '../reports/Pager'
import css from './HistoryPage.module.css'

const entities = ['time', 'absence', 'month', 'person', 'settings', 'task', 'check'] as const

/** The history of changes, newest first: who changed what, when, and why. Nothing in it can be changed or deleted. */
export function HistoryPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const person = params.get('person') || null
  const entity = params.get('entity') || null
  const page = Math.max(1, Number(params.get('page')) || 1)
  const users = useQuery({ queryKey: ['users'], queryFn: api.users })
  const history = useQuery({
    queryKey: ['history', person, entity, page], queryFn: () => api.history({ person, entity }, page), placeholderData: keepPreviousData,
  })

  function change(values: Record<string, string | null>) {
    const next = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!('page' in values)) next.delete('page')
    setParams(next)
  }

  return (
    <>
      <PageHeader title={t('nav.history')} intro={t('history.intro')} />
      <section className="card" aria-labelledby="history-title">
        <div className={css.filters}>
          <h2 id="history-title" className={css.title}>{t('history.title')}</h2>
          <span className="spacer" />
          <label className="field">
            <span className="lbl">{t('history.person')}</span>
            <select className={`input ${css.select}`} value={person ?? ''} onChange={(e) => change({ person: e.target.value || null })}>
              <option value="">{t('history.everyone')}</option>
              {(users.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="lbl">{t('history.what')}</span>
            <select className={`input ${css.select}`} value={entity ?? ''} onChange={(e) => change({ entity: e.target.value || null })}>
              <option value="">{t('history.everything')}</option>
              {entities.map((e) => <option key={e} value={e}>{t(`history.entities.${e}`)}</option>)}
            </select>
          </label>
        </div>
        {!history.data ? (
          history.isError
            ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void history.refetch() }} />
            : <MessagePage text={t('loading')} />
        ) : history.data.rows.length === 0 ? <p className="empty">{t('history.empty')}</p> : (
          <>
            <div className={css.tableWrap}>
              <table className={css.table}>
                <thead>
                  <tr>
                    <th>{t('history.when')}</th>
                    <th>{t('history.who')}</th>
                    <th>{t('history.change')}</th>
                    <th>{t('history.details')}</th>
                    <th>{t('history.reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.rows.map((row) => <Row key={row.id} row={row} tasks={history.data.tasks} />)}
                </tbody>
              </table>
            </div>
            <Pager page={history.data.page} count={history.data.total} perPage={history.data.pageSize} onPage={(n) => change({ page: String(n) })} />
          </>
        )}
      </section>
    </>
  )
}

function Row({ row, tasks }: { row: HistoryRow; tasks: Record<string, string> }) {
  const { t, i18n } = useTranslation()
  const describe = useDescribe()
  const action = [`history.actions.${row.entity}.${row.action}`, `history.actions.${row.action}`].find((key) => i18n.exists(key))
  return (
    <tr>
      <td className={`num ${css.nowrap}`}>{formatDateTime(row.at)}</td>
      <td className={css.nowrap}>{row.actor}</td>
      <td>
        <b>{t(`history.entities.${row.entity}`, { defaultValue: row.entity })}</b>
        <span className={css.sub}>{action ? t(action) : row.action}{row.person && row.person !== row.actor ? ` · ${row.person}` : ''}</span>
      </td>
      <td className={css.details}>
        <ul>{describe(row, tasks).map((line) => <li key={line}>{line}</li>)}</ul>
      </td>
      <td className={row.reason ? css.reason : `${css.reason} ${css.noReason}`}>{row.reason ?? '—'}</td>
    </tr>
  )
}

type Values = Record<string, unknown>

/** Fields listed in this order come first, so an entry, a closed month or a rule reads top to bottom; others keep their order. */
const fieldOrder = [
  'kind', 'taskId', 'start', 'end', 'firstDay', 'lastDay', 'halfDay', 'note', 'validFrom', 'dailyMinutes', 'monthlyMinutes', 'month', 'countedFrom', 'countedTo', 'workdays', 'workedMinutes', 'recognizedMinutes',
  'normMinutes', 'resultMinutes', 'sickDays', 'paidLeaveDays', 'unpaidDays', 'vacationDays', 'unrecordedDays', 'unrecordedDates',
]

function ordered(keys: string[]): string[] {
  const rank = (key: string) => (fieldOrder.includes(key) ? fieldOrder.indexOf(key) : fieldOrder.length)
  return keys.map((key, index) => ({ key, index })).sort((a, b) => rank(a.key) - rank(b.key) || a.index - b.index).map((k) => k.key)
}

/** A long list of days is cut short: the count is in its own field. */
const listShown = 6

const isDate = (value: unknown): boolean => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

const asObject = (value: unknown): Values | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Values : null)

/** What changed, one line per field: "Start: 08:00 → 08:30", or the values of something added or removed. */
function useDescribe() {
  const { t, i18n } = useTranslation()
  const users = useQuery({ queryKey: ['users'], queryFn: api.users })
  const names = new Map((users.data ?? []).map((u) => [u.id, u.name]))

  function label(key: string) {
    return i18n.exists(`history.fields.${key}`) ? t(`history.fields.${key}`) : key
  }

  function value(key: string, raw: unknown, values: Values, tasks: Record<string, string>): string {
    if (raw === null || raw === undefined || raw === '') return '—'
    if ((key === 'taskId' || key === 'parentId') && typeof raw === 'number') return tasks[raw] ?? String(raw)
    if (Array.isArray(raw)) {
      const shown = raw.slice(0, listShown).map((item) => (isDate(item) ? shortDate(item) : value(key, item, values, tasks)))
      return raw.length > listShown ? `${shown.join(', ')} … (+${raw.length - listShown})` : shown.join(', ')
    }
    if (typeof raw === 'boolean') return raw ? t('history.yes') : t('history.no')
    if (typeof raw === 'number') {
      if (/minutes$/i.test(key)) return hm(raw)
      if (key === 'amount') return values.account === 'minutes' ? hm(raw) : formatDays(raw)
      if (/days/i.test(key)) return formatDays(raw)
      return String(raw)
    }
    if (typeof raw === 'string') {
      if (isDate(raw)) return key === 'month' ? monthTitle(raw) : dateWithYear(raw)
      const name = names.get(raw)
      if (name) return name
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(raw)) return `${shortDate(raw.slice(0, 10))} ${raw.slice(11, 16)}`
      if (/^\d{4}-\d{2}-\d{2}T.*Z$/.test(raw)) return formatDateTime(raw)
      const word = [`history.values.${raw}`, `absence.kind.${raw}`, `absence.status.${raw}`, `role.${raw}`].find((k) => i18n.exists(k))
      return word ? t(word) : raw
    }
    return JSON.stringify(raw)
  }

  /** A check is named by its key: the kind of problem, then the day or the entry it is about. */
  function check(row: HistoryRow): string[] {
    const [kind, about] = row.entityId.split(':')
    const name = kind.charAt(0).toLowerCase() + kind.slice(1)
    const lines = [`${label('check')}: ${t(`history.checkKinds.${name}`, { defaultValue: kind })}`]
    if (isDate(about)) lines.push(`${label('date')}: ${dateWithYear(about)}`)
    return lines
  }

  function changes(row: HistoryRow, tasks: Record<string, string>): string[] {
    const before = asObject(row.old)
    const after = asObject(row.new)
    if (before && after) {
      const keys = ordered([...new Set([...Object.keys(before), ...Object.keys(after)])])
      const changed = keys.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      if (changed.length === 0) return [t('history.noChange')]
      return changed.map((key) => `${label(key)}: ${value(key, before[key], before, tasks)} → ${value(key, after[key], after, tasks)}`)
    }
    const only = after ?? before
    if (!only) return []
    return ordered(Object.keys(only))
      .filter((key) => only[key] !== null && only[key] !== undefined && only[key] !== '')
      .map((key) => `${label(key)}: ${value(key, only[key], only, tasks)}`)
  }

  return (row: HistoryRow, tasks: Record<string, string>): string[] =>
    (row.entity === 'check' ? [...check(row), ...changes(row, tasks)] : changes(row, tasks))
}
