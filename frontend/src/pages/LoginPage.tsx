import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import { meKey } from '../auth/useMe'
import { Icon, type IconName } from '../shell/Icon'
import { LanguageSwitch } from '../shell/LanguageSwitch'
import { Bulb, Logo } from '../shell/Logo'
import css from './LoginPage.module.css'

const features = [
  { icon: 'clock', title: 'nav.hours', text: 'login.hoursText' },
  { icon: 'palm', title: 'nav.vacation', text: 'login.vacationText' },
  { icon: 'calendarPlus', title: 'nav.extra', text: 'login.extraText' },
  { icon: 'chart', title: 'nav.reports', text: 'login.reportsText' },
] as const satisfies readonly { icon: IconName; title: string; text: string }[]

export function LoginPage() {
  const { t } = useTranslation()
  return (
    <div className={css.page}>
      <section className={css.brand}>
        <div className={css.logo}><Logo large /></div>
        <div className={css.copy}>
          <p className="lbl">{t('app.name')}</p>
          <h1>{t('login.headline')}</h1>
          <p className={css.intro}>{t('login.intro')}</p>
          <ul className={css.features}>
            {features.map((feature) => (
              <li key={feature.icon}>
                <Icon name={feature.icon} />
                <span><b>{t(feature.title)}</b>{t(feature.text)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Bulb className={css.bulb} />
      </section>
      <section className={css.login} aria-labelledby="login-title">
        <div className={css.card}>
          <div className={css.head}>
            <h2 id="login-title">{t('login.title')}</h2>
            <LanguageSwitch />
          </div>
          <DevLogin />
        </div>
        <p className={css.foot}>© Xarp Tec · {t('app.slogan')}</p>
      </section>
    </div>
  )
}

/** Replaced by Microsoft sign-in in phase 7. The API offers these addresses only in development. */
function DevLogin() {
  const { t } = useTranslation()
  const queries = useQueryClient()
  const users = useQuery({ queryKey: ['dev-users'], queryFn: api.devUsers, retry: false })
  const login = useMutation({
    mutationFn: api.devLogin,
    onSuccess: (me) => queries.setQueryData(meKey, me),
  })

  if (users.isPending) return <p className="sub">{t('loading')}</p>
  if (users.isError) return <p className="sub">{t('login.unavailable')}</p>

  return (
    <>
      <p className="sub">{t('login.devIntro')}</p>
      <div className={css.people}>
        {users.data.map((user) => (
          <button key={user.email} type="button" className={css.person} data-role={user.role} disabled={login.isPending} onClick={() => login.mutate(user.email)}>
            <span className={css.personIcon}><Icon name={user.role === 'admin' ? 'shield' : 'person'} /></span>
            <span className={css.personText}><b>{user.name}</b><span>{t(`role.${user.role}`)} · {user.email}</span></span>
            <span className={css.go} aria-hidden="true">→</span>
          </button>
        ))}
      </div>
      {login.isError && <p className={css.problem} role="alert">{t('login.failed')}</p>}
      <p className={css.note}>{t('login.devNote')}</p>
    </>
  )
}
