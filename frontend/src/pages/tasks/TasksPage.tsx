import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { api, type AdminTask, type TaskCrumb } from '../../api/client'
import { useDebounced } from '../../hooks/useDebounced'
import { formatCount, formatDateTime } from '../../i18n/format'
import { PageHeader } from '../PageHeader'
import { AddTask, EditTask, ImportTasks } from './TaskForms'
import { taskKeys } from './taskKeys'
import css from './TasksPage.module.css'

const crumbText = (crumb: TaskCrumb) => (crumb.number ? `${crumb.number} · ${crumb.name}` : crumb.name)

function idParam(value: string | null): number | null {
  const id = Number(value)
  return value && Number.isSafeInteger(id) && id > 0 ? id : null
}

/** Admins keep the tree of tasks here: Acme GmbH › order › activity, and everything else. */
export function TasksPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const at = idParam(params.get('at'))
  const selected = idParam(params.get('task')) ?? at
  const [search, setSearch] = useState('')
  const [inactive, setInactive] = useState(false)
  const q = useDebounced(search.trim())

  const level = useQuery({
    queryKey: taskKeys.level(at, q, inactive),
    queryFn: () => api.adminTaskLevel(at, q, inactive),
    placeholderData: keepPreviousData,
  })
  const review = useQuery({ queryKey: taskKeys.review, queryFn: api.tasksToReview })

  /** Opens a level of the tree; with a task, that task is chosen for editing. */
  function go(next: number | null, task?: number) {
    setSearch('')
    const values: Record<string, string> = {}
    if (next !== null) values.at = String(next)
    if (task !== undefined && task !== next) values.task = String(task)
    setParams(values)
  }
  const choose = (task: number) => setParams(at === null ? { task: String(task) } : { at: String(at), task: String(task) })

  const node = level.data?.node ?? null
  const crumbs = level.data?.crumbs ?? []
  const items = level.data?.items ?? []
  const total = level.data?.total ?? 0

  return (
    <>
      <PageHeader title={t('nav.tasks')} intro={t('tasks.intro')}>
        <span className="spacer" />
        <label className="chk">
          <input type="checkbox" checked={inactive} onChange={(event) => setInactive(event.target.checked)} />
          {t('tasks.showInactive')}
        </label>
      </PageHeader>

      {review.data && review.data.length > 0 && (
        <section className="card" aria-labelledby="review-title">
          <div className={css.head}>
            <h2 id="review-title">{t('tasks.review.title')}</h2>
            <span className="pill req">{formatCount(review.data.length)}</span>
          </div>
          <p className="sub">{t('tasks.review.intro')}</p>
          <div className={css.rows}>
            {review.data.map((order) => (
              <div key={order.id} className={css.reviewRow}>
                <div className={css.reviewText}>
                  <b><span className="num">{order.number}</span> {order.name !== order.number && order.name}</b>
                  <span className="sub">{order.path} · {t('tasks.review.by', { name: order.createdBy ?? '?', date: formatDateTime(order.createdAt) })}</span>
                </div>
                <button type="button" className="btn sm" onClick={() => go(order.parentId, order.id)}>{t('tasks.review.check')}</button>
              </div>
            ))}
          </div>
        </section>
      )}

      <nav className={css.crumbs} aria-label={t('tasks.path')}>
        <button type="button" onClick={() => go(null)} aria-current={at === null ? 'page' : undefined}>{t('tasks.all')}</button>
        {crumbs.map((crumb, i) => (
          <Fragment key={crumb.id}>
            <span aria-hidden="true">›</span>
            <button type="button" title={crumb.name} onClick={() => go(crumb.id)} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
              {crumbText(crumb)}
            </button>
          </Fragment>
        ))}
      </nav>

      <div className={css.grid}>
        <section className="card" aria-labelledby="level-title">
          <div className={css.head}>
            <h2 id="level-title">{node ? crumbText(node) : t('tasks.all')}</h2>
            <span className="spacer" />
            <input
              className={`input ${css.search}`} type="search" autoComplete="off" value={search}
              placeholder={t('tasks.search')} aria-label={t('tasks.search')} onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {level.isError ? (
            <p className="empty">{t('error.noServer')}</p>
          ) : level.isPending ? (
            <p className="empty">{t('loading')}</p>
          ) : items.length === 0 ? (
            <p className="empty">{q ? t('tasks.nothingFound') : node ? t('tasks.noSubtasks') : t('tasks.noTasks')}</p>
          ) : (
            <div className={css.rows}>
              {items.map((item) => (
                <TaskRow key={item.id} item={item} selected={item.id === selected} onChoose={() => choose(item.id)} onOpen={() => go(item.id)} />
              ))}
            </div>
          )}
          {items.length > 0 && (
            <p className="sub">
              {total > items.length
                ? t('tasks.countLimited', { shown: formatCount(items.length), total: formatCount(total) })
                : t('tasks.count', { n: formatCount(total) })}
            </p>
          )}
        </section>

        <aside className={css.side}>
          {selected !== null && <EditTask key={`edit-${selected}`} id={selected} at={at} path={crumbs.map((crumb) => crumb.name)} />}
          <AddTask key={`add-${at ?? 'top'}`} parent={node} waiting={level.isPending || level.isPlaceholderData} />
          {at === null && <ImportTasks />}
        </aside>
      </div>
    </>
  )
}

function TaskRow({ item, selected, onChoose, onOpen }: { item: AdminTask; selected: boolean; onChoose: () => void; onOpen: () => void }) {
  const { t } = useTranslation()
  const classes = [css.row, item.isLive ? '' : css.off, selected ? css.selected : ''].filter(Boolean).join(' ')
  return (
    <div className={classes}>
      <button type="button" className={css.name} title={t('tasks.editNamed', { name: item.name })} aria-pressed={selected} onClick={onChoose}>
        {item.number && <span className={css.number}>{item.number}</span>}
        <span className={css.text}>{item.name}</span>
      </button>
      <span className={css.pills}>
        {!item.isActive && <span className="pill no">{t('tasks.pill.inactive')}</span>}
        {item.parentId !== null && !item.isBookable && <span className="pill ex">{t('tasks.pill.notBookable')}</span>}
        {item.needsReview && <span className="pill req">{t('tasks.pill.toReview')}</span>}
        {!item.fromTimr && <span className="pill ok">{t('tasks.pill.addedHere')}</span>}
        {item.children > 0 && <span className="pill ex">{t('tasks.pill.sub', { n: formatCount(item.children) })}</span>}
      </span>
      <button type="button" className="btn sm" aria-label={t('tasks.openNamed', { name: item.name })} onClick={onOpen}>
        {t('tasks.open')} ›
      </button>
    </div>
  )
}
