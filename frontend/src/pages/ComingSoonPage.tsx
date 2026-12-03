import { useTranslation } from 'react-i18next'
import type { Page } from '../shell/navigation'
import { PageHeader } from './PageHeader'

/** Stands in for a page until its phase of the plan is built. */
export function ComingSoonPage({ page }: { page: Page }) {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t(`nav.${page.id}`)} />
      <section className="card"><p className="empty">{t('page.comingSoon', { phase: page.phase })}</p></section>
    </>
  )
}
