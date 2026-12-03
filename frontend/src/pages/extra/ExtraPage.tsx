import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, type HoursAccount, type MonthView, type TeamHours } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { useRuleNumbers } from '../../rules/rules'
import { formatDateTime } from '../../i18n/format'
import { monthPill, settlementKeys, signedHm, tone, useAbsenceSummary } from '../../settlement/settlement'
import { Unrecorded } from '../../settlement/Unrecorded'
import { companyClock, dateWithYear, hm, monthEnd, monthName, monthTitle, shortDate } from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import css from './ExtraPage.module.css'

/**
 * The hours account: every month against the norm, what is already on the account and what still waits for an admin.
 * Admins also see everyone's months.
 */
export function ExtraPage() {
  const { t } = useTranslation()
  const me = useMe()
  const rules = useRuleNumbers()
  const [thisYear] = useState(() => Number(companyClock(Date.now()).date.slice(0, 4)))
  const [year, setYear] = useState(thisYear)
  const account = useQuery({ queryKey: settlementKeys.account(year), queryFn: () => api.hoursAccount(year), placeholderData: keepPreviousData })
  const isAdmin = me.data?.role === 'admin'
  const team = useQuery({
    queryKey: settlementKeys.team(year), queryFn: () => api.teamHours(year), enabled: isAdmin, placeholderData: keepPreviousData,
  })

  const firstYear = Math.min(account.data?.firstYear ?? thisYear, thisYear)
  const header = (
    <PageHeader title={t('nav.extra')} intro={t('extra.intro', rules)}>
      <span className="spacer" />
      <div className={css.yearNav}>
        <button type="button" className="btn sm ghost" aria-label={t('extra.previousYear')} disabled={year <= firstYear} onClick={() => setYear(year - 1)}>←</button>
        <span className="num" aria-live="polite">{year}</span>
        <button type="button" className="btn sm ghost" aria-label={t('extra.nextYear')} disabled={year >= thisYear} onClick={() => setYear(year + 1)}>→</button>
      </div>
    </PageHeader>
  )
  if (!account.data) {
    return (
      <>
        {header}
        {account.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void account.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }

  return (
    <>
      {header}
      <Balance account={account.data} />
      <Months account={account.data} />
      {isAdmin && team.data && <Team team={team.data} />}
      <p className={css.rules}>{t('extra.rules', rules)}</p>
    </>
  )
}

function Balance({ account }: { account: HoursAccount }) {
  const { t } = useTranslation()
  const running = account.months.find((m) => m.state === 'running')
  const waiting = account.months.filter((m) => m.state === 'waiting')
  const waitingSum = waiting.reduce((sum, m) => sum + m.result, 0)
  const counted = running ? running.worked + running.recognized : 0
  const left = running ? running.norm - counted : 0
  return (
    <section aria-label={t('extra.balance')} className={css.kpis}>
      <div className={css.main}>
        <span className="lbl">{t('extra.balance')}</span>
        <b>{signedHm(account.balance)} h</b>
        <small>{account.closedThrough ? t('extra.balanceNote', { date: dateWithYear(account.closedThrough) }) : t('extra.balanceNone')}</small>
      </div>
      <div>
        <span className="lbl">{t('extra.yearResult', { year: account.year })}</span>
        <b style={{ color: tone(account.yearResult) }}>{signedHm(account.yearResult)}</b>
        <small>{t('extra.yearResultNote')}</small>
      </div>
      {running && (
        <div>
          <span className="lbl">{t('extra.running', { month: monthName(running.month) })}</span>
          <b>{hm(counted)}</b>
          <small>
            {t('extra.runningOf', { norm: hm(running.norm) })} · {left > 0 ? t('extra.toGo', { time: hm(left) }) : t('extra.over', { time: hm(-left) })}
          </small>
        </div>
      )}
      <div>
        <span className="lbl">{t('extra.waiting')}</span>
        <b style={{ color: waiting.length ? tone(waitingSum) : undefined }}>{waiting.length ? signedHm(waitingSum) : '—'}</b>
        <small>{waiting.length ? t('extra.waitingNote', { n: waiting.length }) : t('extra.waitingNone')}</small>
      </div>
      <div>
        <span className="lbl">{t('extra.opening')}</span>
        <b>{signedHm(account.opening)}</b>
        <small>{t('extra.openingNote', { date: dateWithYear(account.countedFrom) })}</small>
      </div>
    </section>
  )
}

function Months({ account }: { account: HoursAccount }) {
  const { t } = useTranslation()
  const away = useAbsenceSummary()
  return (
    <section className="card" aria-labelledby="months-title">
      <h2 id="months-title">{t('extra.months', { year: account.year })}</h2>
      {account.months.length === 0 ? <p className="empty">{t('extra.monthsEmpty', { year: account.year })}</p> : (
        <div className={css.tableWrap}>
          <table className={css.table}>
            <thead>
              <tr>
                <th scope="col">{t('extra.col.month')}</th>
                <th scope="col" className={css.number}>{t('extra.col.norm')}</th>
                <th scope="col" className={css.number}>{t('extra.col.worked')}</th>
                <th scope="col" className={css.number}>{t('extra.col.recognized')}</th>
                <th scope="col" className={css.number}>{t('extra.col.result')}</th>
                <th scope="col" className={css.number}>{t('extra.col.after')}</th>
                <th scope="col">{t('extra.col.away')}</th>
                <th scope="col">{t('extra.col.unrecorded')}</th>
                <th scope="col">{t('extra.col.state')}</th>
              </tr>
            </thead>
            <tbody>
              {account.months.map((m) => (
                <tr key={m.month} className={m.state === 'closed' ? undefined : css.open}>
                  <th scope="row">
                    <span className={css.monthName}>{monthName(m.month)}</span>
                    <small className={css.detail}>
                      {t('extra.workdays', { n: m.workdays })}
                      {isPartial(m) && ` · ${t('extra.partial', { from: shortDate(m.from), to: shortDate(m.to) })}`}
                    </small>
                  </th>
                  <td className={`num ${css.number}`}>{hm(m.norm)}</td>
                  <td className={`num ${css.number}`}>{hm(m.worked)}</td>
                  <td className={`num ${css.number}`}>{m.recognized ? hm(m.recognized) : '—'}</td>
                  <td className={`num ${css.number} ${css.result}`} style={{ color: tone(m.result) }}>{signedHm(m.result)}</td>
                  <td className={`num ${css.number}`}>{m.balanceAfter == null ? '—' : signedHm(m.balanceAfter)}</td>
                  <td className={css.away}>{away(m) || '—'}</td>
                  <td><Unrecorded month={m} /></td>
                  <td>
                    <span className={`pill ${monthPill(m.state)}`}>{t(`extra.state.${m.state}`)}</span>
                    {m.closedBy && m.closedAt && <small className={css.detail}>{t('extra.closedBy', { name: m.closedBy, date: formatDateTime(m.closedAt) })}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** A month the person started or left in: only some of its days count. */
const isPartial = (m: MonthView) => m.from !== m.month || m.to !== monthEnd(m.month)

/** Everyone's month results. Months not closed yet are shown pale: they are not on the account yet. */
function Team({ team }: { team: TeamHours }) {
  const { t } = useTranslation()
  // Months before anyone's opening balance stay out.
  const months = team.months.filter((month) => team.people.some((person) => person.months.some((m) => m.month === month)))
  return (
    <section className="card" aria-labelledby="team-title">
      <h2 id="team-title">{t('extra.team.title', { year: team.year })}</h2>
      <p className="sub">{t('extra.team.sub')}</p>
      <div className={css.tableWrap}>
        <table className={`${css.table} ${css.team}`}>
          <thead>
            <tr>
              <th scope="col">{t('extra.team.person')}</th>
              {months.map((month) => <th key={month} scope="col" className={css.number} title={monthTitle(month)}>{monthName(month).slice(0, 3)}</th>)}
              <th scope="col" className={css.number}>{t('extra.team.year')}</th>
              <th scope="col" className={css.number}>{t('extra.team.balance')}</th>
            </tr>
          </thead>
          <tbody>
            {team.people.map((person) => (
              <tr key={person.id} className={person.isActive ? undefined : css.inactive}>
                <th scope="row">
                  {person.name}
                  {person.isMe && <small className={css.you}> · {t('extra.team.you')}</small>}
                  {!person.isActive && <small className={css.you}> · {t('extra.team.inactive')}</small>}
                </th>
                {months.map((month) => {
                  const cell = person.months.find((m) => m.month === month)
                  if (!cell) return <td key={month} className={`num ${css.number} ${css.none}`}>·</td>
                  return (
                    <td
                      key={month} className={`num ${css.number} ${cell.state === 'closed' ? '' : css.pale}`} style={{ color: tone(cell.result) }}
                      title={`${monthTitle(month)}: ${t(`extra.state.${cell.state}`)}`}
                    >
                      {signedHm(cell.result)}
                    </td>
                  )
                })}
                <td className={`num ${css.number} ${css.result}`} style={{ color: tone(person.yearResult) }}>{signedHm(person.yearResult)}</td>
                <td className={`num ${css.number} ${css.result}`} style={{ color: tone(person.balance) }}>{signedHm(person.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
