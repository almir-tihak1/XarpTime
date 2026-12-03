import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api, ApiError, type CheckSeverity, type CheckView } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { formatDateTime } from '../../i18n/format'
import { useToast } from '../../shell/useToast'
import { taskTitle } from '../../tasks/taskView'
import { dateOf, dateWithYear, hm, longDay, shortDate, timeOf } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import css from './ChecksPage.module.css'

const checkKeys = {
  all: ['checks'] as const,
  /** Null: your own; "all": everyone who works here now; otherwise one person. */
  list: (person: string | null) => ['checks', person ?? 'mine'] as const,
  users: ['checks', 'users'] as const,
}

type Show = 'all' | CheckSeverity

/**
 * Validations: problems in recorded time that can still be fixed. Everyone sees their own; admins see everyone's and
 * can choose a person. A problem can be ignored, and stays ignored while it lasts.
 */
export function ChecksPage() {
  const { t } = useTranslation()
  const me = useMe().data
  const isAdmin = me?.role === 'admin'
  const [person, setPerson] = useState('all')
  const [show, setShow] = useState<Show>('all')
  const [showIgnored, setShowIgnored] = useState(false)
  const asked = isAdmin ? person : null

  const list = useQuery({
    queryKey: checkKeys.list(asked),
    queryFn: () => (asked === null ? api.myChecks() : api.teamChecks(asked === 'all' ? null : asked)),
    placeholderData: keepPreviousData,
  })
  const users = useQuery({ queryKey: checkKeys.users, queryFn: api.users, enabled: isAdmin })

  const header = <PageHeader title={t('nav.checks')} intro={isAdmin ? t('checks.introAdmin') : t('checks.intro')} />
  if (!list.data || !me) {
    return (
      <>
        {header}
        {list.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void list.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }

  const checks = list.data.checks
  const counted = checks.filter((c) => !c.ignored)
  const errors = counted.filter((c) => c.severity === 'error').length
  const warnings = counted.length - errors
  const ignored = checks.length - counted.length
  const shown = checks.filter((c) => (showIgnored || !c.ignored) && (show === 'all' || c.severity === show))
  const one = asked !== 'all' && list.data.people.length === 1 ? list.data.people[0] : null
  // Everyone else who works here, by name, after "Everyone" and yourself; and whoever is chosen, also after leaving.
  const others = (users.data ?? [])
    .filter((u) => u.id !== me.id && (u.isActive || u.id === person))
    .sort((a, b) => a.name.localeCompare(b.name))

  const empty = counted.length > 0 ? t('checks.empty.filter')
    : asked === null || one?.isMe ? t('checks.empty.mine')
    : one ? t('checks.empty.person', { name: one.name })
    : t('checks.empty.everyone')

  return (
    <>
      {header}
      <div className={css.bar}>
        <div className="seg" role="group" aria-label={t('checks.show')}>
          {(['all', 'error', 'warning'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={show === value} onClick={() => setShow(value)}>
              {value === 'all' ? t('checks.all') : value === 'error' ? t('checks.errors') : t('checks.warnings')}
            </button>
          ))}
        </div>
        {isAdmin && (
          <label className={css.person}>
            <span>{t('checks.person')}</span>
            <select className="input" value={person} onChange={(event) => setPerson(event.target.value)}>
              <option value="all">{t('checks.everyone')}</option>
              <option value={me.id}>{me.name}</option>
              {others.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        )}
        <span className={css.counts} aria-live="polite">
          <span className={`pill ${errors ? 'no' : 'ex'}`}>{t('checks.count.errors', { count: errors })}</span>
          <span className={`pill ${warnings ? 'req' : 'ex'}`}>{t('checks.count.warnings', { count: warnings })}</span>
          {ignored > 0 && <span className="pill ex">{t('checks.count.ignored', { count: ignored })}</span>}
        </span>
        <span className="spacer" />
        <label className="chk">
          <input type="checkbox" checked={showIgnored} onChange={(event) => setShowIgnored(event.target.checked)} />
          {t('checks.showIgnored')}
        </label>
      </div>
      <section className={`card ${css.list}`} aria-label={t('nav.checks')} aria-busy={list.isFetching}>
        {one && <p className={css.since}>{t('checks.since', { date: dateWithYear(one.from) })}</p>}
        {shown.length === 0
          ? <p className="empty">{empty}</p>
          : <Days checks={shown} meId={me.id} withNames={asked === 'all'} />}
      </section>
      <p className={css.rules}>{t('checks.rules')}</p>
    </>
  )
}

function Days({ checks, meId, withNames }: { checks: CheckView[]; meId: string; withNames: boolean }) {
  const days = [...new Set(checks.map((c) => c.day))]
  return days.map((day) => (
    <div key={day} className={css.day}>
      <h3 className={css.dayTitle}>{longDay(day)}</h3>
      <ul>
        {checks.filter((c) => c.day === day).map((check) => (
          <Row key={`${check.personId}:${check.key}`} check={check} mine={check.personId === meId} withName={withNames} />
        ))}
      </ul>
    </div>
  ))
}

function Row({ check, mine, withName }: { check: CheckView; mine: boolean; withName: boolean }) {
  const { t } = useTranslation()
  const describe = useDescribe()
  const ignore = useIgnore(check, mine)
  const { title, detail } = describe(check)

  return (
    <li className={`${css.row} ${check.ignored ? css.ignored : ''}`}>
      <span className={`${css.sev} ${check.severity === 'error' ? css.error : css.warning}`} role="img" aria-label={t(`checks.severity.${check.severity}`)}>!</span>
      <div className={css.text}>
        {withName && <span className={css.who}>{check.personName}</span>}
        <b>{title}</b>
        <span className={css.detail}>{detail}</span>
        {check.ignored && check.ignoredAt && (
          <span className={css.detail}>{t('checks.ignoredBy', { name: check.ignoredBy ?? '—', when: formatDateTime(check.ignoredAt) })}</span>
        )}
      </div>
      <span className={css.actions}>
        {/* Someone else's day opens in their hours, where an admin fixes it with a reason. */}
        <Link className="btn sm primary" to={mine ? `/hours?day=${check.day}` : `/hours?day=${check.day}&person=${check.personId}`}>
          {check.entryId ? t('checks.fix') : t('checks.openDay')}
        </Link>
        {!mine && (
          <Link
            className="btn sm" title={t('checks.inReportsTitle', { name: check.personName })}
            to={`/reports?mode=day&from=${check.day}&person=${check.personId}`}
          >{t('checks.inReports')}</Link>
        )}
        <button type="button" className="btn sm ghost" disabled={ignore.isPending} onClick={() => ignore.mutate(!check.ignored)}>
          {check.ignored ? t('checks.restore') : t('checks.ignore')}
        </button>
      </span>
    </li>
  )
}

/** The title and the explanation of a problem, in the person's language. */
function useDescribe() {
  const { t } = useTranslation()
  return (check: CheckView) => {
    const kind = check.kind === 'running' && check.isBreak ? 'runningBreak' : check.kind
    const values = {
      hours: hm(check.minutes ?? 0),
      time: check.start ? `${timeOf(check.start)}–${check.end ? timeOf(check.end) : t('checks.now')}` : '',
      start: check.start ? `${shortDate(dateOf(check.start))} ${timeOf(check.start)}` : '',
      task: check.task ? taskTitle(check.task) : t('checks.noTask'),
      absence: check.absence ? t(`absence.kind.${check.absence}`).toLowerCase() : '',
    }
    return { title: t(`checks.kind.${kind}.title`, values), detail: t(`checks.kind.${kind}.detail`, values) }
  }
}

/** Ignores a problem, or counts it again. Your own through /checks, anyone else's through the admin checks. */
function useIgnore(check: CheckView, mine: boolean) {
  const { t } = useTranslation()
  const toast = useToast()
  const queries = useQueryClient()
  return useMutation({
    mutationFn: (ignore: boolean) => (mine ? api.ignoreMine(check.key, ignore) : api.ignoreAny(check.personId, check.key, ignore)),
    onSuccess: (_, ignore) => toast(ignore ? t('checks.ignored') : t('checks.restored')),
    onError: (error) => toast(error instanceof ApiError && error.status === 404 ? t('checks.error.gone') : t('checks.error.failed')),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: checkKeys.all })
      void queries.invalidateQueries({ queryKey: ['badges'] })
    },
  })
}
