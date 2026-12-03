import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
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
          <SignIn />
        </div>
        <p className={css.foot}>© Xarp Tec · {t('app.slogan')}</p>
      </section>
    </div>
  )
}

const problems = ['unknown', 'inactive', 'taken', 'failed'] as const

/** Microsoft sign-in where the app is registered with Microsoft, and the development sign-in on a developer's computer. */
function SignIn() {
  const { t } = useTranslation()
  const location = useLocation()
  const methods = useQuery({ queryKey: ['sign-in-methods'], queryFn: api.signInMethods, retry: false })
  // After a failed Microsoft sign-in the API sends the browser back here with the reason.
  const params = new URLSearchParams(location.search)
  const problem = problems.find((p) => p === params.get('signin'))

  if (methods.isPending) return <p className="sub">{t('loading')}</p>
  if (methods.isError) return <p className="sub">{t('login.unavailable')}</p>

  params.delete('signin')
  const rest = params.toString()
  const returnUrl = `${location.pathname}${rest ? `?${rest}` : ''}`
  return (
    <>
      {problem && <p className={css.problem} role="alert">{t(`login.problem.${problem}`)}</p>}
      {methods.data.microsoft && (
        <>
          <p className="sub">{t('login.microsoftIntro')}</p>
          <a className={css.microsoft} href={api.microsoftSignIn(returnUrl)}>
            <MicrosoftMark />
            <span>{t('login.microsoft')}</span>
          </a>
          <p className={css.note}>{t('login.microsoftNote')}</p>
        </>
      )}
      {methods.data.dev && <DevLogin />}
      {!methods.data.microsoft && !methods.data.dev && <p className="sub">{t('login.unavailable')}</p>}
    </>
  )
}

/** Microsoft's four squares, as on every "Sign in with Microsoft" button. */
function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" width="20" height="20" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  )
}

/** The API offers these addresses only in development. */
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
