import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { api, type TeamAbsence, type TeamPerson } from '../api/client'
import { addDays, addMonths, isWeekend, monthEnd, monthStart, monthTitle, shortDate, weekdayInitial } from '../time/time'
import { absenceKeys, kindColor } from './absences'
import css from './TeamCalendar.module.css'

/** Where the person's own row was clicked, and which days are chosen in the form. */
export interface Picking {
  onPick: (date: string) => void
  from: string
  to: string
}

/**
 * Who is away, one month at a time. The top row counts the people away on each working day.
 * Colleagues see that someone is away, never why; admins and the person themselves see the kind.
 */
export function TeamCalendar({ today, picking }: { today: string; picking?: Picking }) {
  const { t } = useTranslation()
  const [month, setMonth] = useState(() => monthStart(today))
  const last = monthEnd(month)
  const team = useQuery({
    queryKey: absenceKeys.team(month, last), queryFn: () => api.team(month, last), placeholderData: keepPreviousData,
  })

  const days: string[] = []
  for (let day = month; day <= last; day = addDays(day, 1)) days.push(day)
  const people = team.data?.people ?? []
  const away = days.map((day) => (isWeekend(day) ? 0 : people.filter((p) => absenceOn(p, day)).length))
  const most = Math.max(1, ...away)
  const crowded = Math.max(2, Math.ceil(people.length * 0.4))
  const thisMonth = month === monthStart(today)

  return (
    <section className="card" aria-labelledby="team-title">
      <div className={css.head}>
        <div>
          <h2 id="team-title">{t('vacation.team.title')}</h2>
          <p className="sub">{t('vacation.team.sub')}</p>
        </div>
        <span className="spacer" />
        <div className={css.nav}>
          <button type="button" className="btn sm ghost" aria-label={t('vacation.team.previous')} onClick={() => setMonth(addMonths(month, -1))}>←</button>
          <button type="button" className="btn sm" disabled={thisMonth} onClick={() => setMonth(monthStart(today))}>{t('vacation.team.this')}</button>
          <button type="button" className="btn sm ghost" aria-label={t('vacation.team.next')} onClick={() => setMonth(addMonths(month, 1))}>→</button>
        </div>
      </div>
      <h3 className={css.month}>{monthTitle(month)}</h3>
      <div className={css.scroll}>
        <div className={css.grid} style={{ '--days': days.length } as CSSProperties} role="table" aria-label={`${t('vacation.team.title')} · ${monthTitle(month)}`}>
          <div role="row" className={css.rowContents}>
            <span role="columnheader" />
            {days.map((day) => (
              <span key={day} role="columnheader" className={cellClass(css.dayHead, day, today)}>
                {weekdayInitial(day)}<b>{Number(day.slice(8))}</b>
              </span>
            ))}
          </div>
          <div role="row" className={css.rowContents}>
            <span role="rowheader" className={css.countLabel}>{t('vacation.team.count')}</span>
            {days.map((day, i) => (
              <span
                key={day} role="cell" className={`${css.count} ${away[i] >= crowded ? css.crowded : ''}`}
                title={t('vacation.team.countTitle', { date: shortDate(day), n: away[i] })}
              >
                {away[i] > 0 && <i style={{ height: `${(away[i] / most) * 100}%` }} />}
              </span>
            ))}
          </div>
          {people.map((person) => (
            <div key={person.id} role="row" className={css.rowContents}>
              <span role="rowheader" className={css.name} title={person.name}>
                {person.name}{person.isMe && <span className={css.me}> · {t('vacation.team.you')}</span>}
              </span>
              {days.map((day, i) => {
                const absence = isWeekend(day) ? null : absenceOn(person, day)
                const chosen = person.isMe && picking && picking.from && day >= picking.from && day <= (picking.to || picking.from)
                const cell = (
                  <>
                    {absence && (
                      <i
                        className={[
                          css.bar,
                          i === 0 || absenceOn(person, previousWorkday(day)) !== absence ? css.first : '',
                          i === days.length - 1 || absenceOn(person, nextWorkday(day)) !== absence ? css.last : '',
                          absence.status === 'pending' ? css.pending : '',
                          absence.halfDay ? css.half : '',
                        ].join(' ')}
                        style={{ backgroundColor: kindColor(absence.kind) }}
                      />
                    )}
                  </>
                )
                const label = `${person.name} · ${shortDate(day)}${absence ? ` · ${absence.kind ? t(`absence.kind.${absence.kind}`) : t('absence.away')}${absence.halfDay ? ` ${t('absence.half')}` : ''} · ${t(`absence.status.${absence.status}`)}` : ''}`
                const className = `${cellClass(css.day, day, today)} ${chosen ? css.chosen : ''}`
                return person.isMe && picking && !isWeekend(day) ? (
                  <button key={day} type="button" role="cell" className={className} title={label} aria-label={label} onClick={() => picking.onPick(day)}>
                    {cell}
                  </button>
                ) : (
                  <span key={day} role="cell" className={className} title={absence ? label : undefined}>{cell}</span>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      {picking && <p className={css.hint}>{t('vacation.team.pickHint')}</p>}
    </section>
  )
}

function absenceOn(person: TeamPerson, day: string): TeamAbsence | null {
  return person.absences.find((a) => a.firstDay <= day && a.lastDay >= day) ?? null
}

/** Bars run over weekends without a break: the next and previous working days decide where a bar ends. */
function nextWorkday(day: string) {
  let next = addDays(day, 1)
  while (isWeekend(next)) next = addDays(next, 1)
  return next
}

function previousWorkday(day: string) {
  let previous = addDays(day, -1)
  while (isWeekend(previous)) previous = addDays(previous, -1)
  return previous
}

function cellClass(base: string, day: string, today: string) {
  return [base, isWeekend(day) ? css.weekend : '', day === today ? css.today : ''].join(' ')
}
