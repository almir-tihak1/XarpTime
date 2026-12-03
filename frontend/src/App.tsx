import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes } from 'react-router'
import { useMe } from './auth/useMe'
import { isLanguage } from './i18n'
import { ComingSoonPage } from './pages/ComingSoonPage'
import { LoginPage } from './pages/LoginPage'
import { MessagePage } from './pages/MessagePage'
import { pages, type Page } from './shell/navigation'
import { Shell } from './shell/Shell'
import { ChecksPage } from './pages/checks/ChecksPage'
import { ExtraPage } from './pages/extra/ExtraPage'
import { HistoryPage } from './pages/history/HistoryPage'
import { HoursPage } from './pages/hours/HoursPage'
import { MonthsPage } from './pages/months/MonthsPage'
import { PeoplePage } from './pages/people/PeoplePage'
import { ReportsPage } from './pages/reports/ReportsPage'
import { RequestsPage } from './pages/requests/RequestsPage'
import { SettingsPage } from './pages/settings/SettingsPage'
import { TasksPage } from './pages/tasks/TasksPage'
import { VacationPage } from './pages/vacation/VacationPage'

export function App() {
  const { t, i18n } = useTranslation()
  const { data: me, isPending, isError, refetch } = useMe()

  // After sign-in the language saved on the account wins over the one used on the sign-in page.
  const accountLanguage = me?.language
  useEffect(() => {
    if (isLanguage(accountLanguage)) void i18n.changeLanguage(accountLanguage)
  }, [accountLanguage, i18n])

  if (isPending) return <MessagePage text={t('loading')} />
  if (isError) return <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void refetch() }} />
  if (!me) return <LoginPage />

  return (
    <Routes>
      <Route element={<Shell me={me} />}>
        <Route index element={<Navigate to="/hours" replace />} />
        {pages.map((page) => (
          <Route
            key={page.id}
            path={page.id}
            element={page.adminOnly && me.role !== 'admin' ? <MessagePage text={t('error.notAllowed')} /> : <PageFor page={page} />}
          />
        ))}
        <Route path="*" element={<MessagePage text={t('error.notFound')} />} />
      </Route>
    </Routes>
  )
}

/** The pages that are built so far. The rest say in which phase they come. */
function PageFor({ page }: { page: Page }) {
  switch (page.id) {
    case 'hours': return <HoursPage />
    case 'vacation': return <VacationPage />
    case 'extra': return <ExtraPage />
    case 'checks': return <ChecksPage />
    case 'reports': return <ReportsPage />
    case 'requests': return <RequestsPage />
    case 'months': return <MonthsPage />
    case 'tasks': return <TasksPage />
    case 'people': return <PeoplePage />
    case 'settings': return <SettingsPage />
    case 'history': return <HistoryPage />
    default: return <ComingSoonPage page={page} />
  }
}
