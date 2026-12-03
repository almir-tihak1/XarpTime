import { useTranslation } from 'react-i18next'
import { formatCount } from '../../i18n/format'
import css from './ReportsPage.module.css'

/** Pages of a table: "11–20 of 34", previous, the first, last and nearby page numbers, and next. */
export function Pager({ page, count, perPage, onPage }: { page: number; count: number; perPage: number; onPage: (page: number) => void }) {
  const { t } = useTranslation()
  if (count <= perPage) return <div className={css.pager}><span className={css.pageInfo}>{t('reports.pager.rows', { count })}</span></div>

  const pages = Math.ceil(count / perPage)
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)
  const from = (page - 1) * perPage + 1
  const to = Math.min(count, page * perPage)
  return (
    <nav className={css.pager} aria-label={t('reports.pager.page', { n: page })}>
      <span className={css.pageInfo}>{t('reports.pager.range', { from: formatCount(from), to: formatCount(to), total: formatCount(count) })}</span>
      <span className="spacer" />
      <button type="button" className="btn sm ghost" disabled={page === 1} onClick={() => onPage(page - 1)}>{t('reports.pager.previous')}</button>
      {numbers.map((n, i) => (
        <span key={n} className={css.pageGroup}>
          {i > 0 && n - numbers[i - 1] > 1 && <span className={css.dots}>…</span>}
          <button
            type="button" className={`btn sm ${n === page ? css.current : 'ghost'}`} aria-current={n === page ? 'page' : undefined}
            aria-label={t('reports.pager.page', { n })} onClick={() => onPage(n)}
          >{n}</button>
        </span>
      ))}
      <button type="button" className="btn sm ghost" disabled={page === pages} onClick={() => onPage(page + 1)}>{t('reports.pager.next')}</button>
    </nav>
  )
}
