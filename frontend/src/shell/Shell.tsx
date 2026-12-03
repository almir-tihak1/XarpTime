import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { api, type Me } from '../api/client'
import { meKey } from '../auth/useMe'
import { Icon } from './Icon'
import { LanguageSwitch } from './LanguageSwitch'
import { Logo } from './Logo'
import { groups, pagesFor, type PageId } from './navigation'
import css from './Shell.module.css'
import { ToastProvider } from './Toast'

export function Shell({ me }: { me: Me }) {
  const { t } = useTranslation()
  const queries = useQueryClient()

  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      // Forget everything that was loaded for this person. "me" must stay in the cache, because the
      // app listens to it and opens the sign-in page when it becomes null.
      queries.removeQueries({ predicate: (query) => query.queryKey[0] !== meKey[0] })
      queries.setQueryData(meKey, null)
    },
  })
  const changeLanguage = useMutation({
    mutationFn: api.changeLanguage,
    onSuccess: (updated) => queries.setQueryData(meKey, updated),
  })

  // Requests waiting for an admin, and problems in recorded time, as counts in the menu.
  const badges = useQuery({ queryKey: ['badges'], queryFn: api.badges, refetchInterval: 60_000 })
  const countOf = (id: PageId) => (id === 'requests' ? badges.data?.requests : id === 'checks' ? badges.data?.checks : 0) ?? 0

  const visible = pagesFor(me.role)
  const problem = changeLanguage.isError ? t('error.languageFailed') : logout.isError ? t('error.noServer') : null

  return (
    <div className={css.app}>
      <aside className={css.side}>
        <Logo />
        <nav className={css.nav} aria-label={t('nav.main')}>
          {groups.map((group) => {
            const items = visible.filter((page) => page.group === group)
            return items.length > 0 && (
              <div className={css.group} key={group}>
                <span className="lbl">{t(`nav.${group}`)}</span>
                {items.map((page) => {
                  const count = countOf(page.id)
                  return (
                    <NavLink key={page.id} to={`/${page.id}`}>
                      <Icon name={page.icon} />
                      {t(`nav.${page.id}`)}
                      {count > 0 && (
                        <span className={`${css.badge} ${page.id === 'checks' ? css.warnBadge : ''}`} title={t(`nav.badge.${page.id}`, { count })}>
                          {count > 99 ? '99+' : count}
                        </span>
                      )}
                    </NavLink>
                  )
                })}
              </div>
            )
          })}
        </nav>
        <div className={css.foot}>
          <div className={css.me}>
            <span className={css.avatar} aria-hidden="true">{me.name.charAt(0)}</span>
            <div>
              <b>{me.name}</b>
              <small>{t(`role.${me.role}`)}</small>
            </div>
          </div>
          <div className={css.actions}>
            <LanguageSwitch onChange={(language) => changeLanguage.mutate(language)} />
            <button type="button" className="btn sm ghost" disabled={logout.isPending} onClick={() => logout.mutate()}>
              <span className={css.smallIcon}><Icon name="signOut" /></span>
              {t('nav.signOut')}
            </button>
          </div>
          {problem && <p className={css.problem} role="alert">{problem}</p>}
        </div>
      </aside>
      <main className={css.main}>
        <ToastProvider>
          <Outlet />
        </ToastProvider>
      </main>
    </div>
  )
}
