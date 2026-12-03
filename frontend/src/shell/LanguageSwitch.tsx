import { useTranslation } from 'react-i18next'
import { languages, type Language } from '../i18n'
import css from './LanguageSwitch.module.css'

const names: Record<Language, string> = { bs: 'Bosanski', en: 'English' }

export function LanguageSwitch({ onChange }: { onChange?: (language: Language) => void }) {
  const { t, i18n } = useTranslation()
  return (
    <div className={css.switch} role="group" aria-label={t('language.label')}>
      {languages.map((language) => (
        <button
          key={language}
          type="button"
          lang={language}
          aria-pressed={i18n.language === language}
          aria-label={names[language]}
          title={names[language]}
          onClick={() => {
            if (i18n.language === language) return
            void i18n.changeLanguage(language)
            onChange?.(language)
          }}
        >
          {language.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
