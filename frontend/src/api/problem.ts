import { useTranslation } from 'react-i18next'
import { ApiError } from './client'

/**
 * The message for a refused form, in the person's language. Looks for <prefix>.error.<field>.<code>, then
 * <prefix>.error.<code>; a missing thing is <prefix>.error.gone, anything else <prefix>.error.failed.
 */
export function useFormProblem(prefix: string) {
  const { t, i18n } = useTranslation()
  return (error: unknown) => {
    if (error instanceof ApiError) {
      const keys = [error.field && `${prefix}.error.${error.field}.${error.code}`, error.code && `${prefix}.error.${error.code}`]
      for (const key of keys) if (key && i18n.exists(key)) return t(key)
      if (error.status === 404) return t(`${prefix}.error.gone`)
    }
    return t(`${prefix}.error.failed`)
  }
}
