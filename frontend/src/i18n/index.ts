import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { bs } from './bs'
import { en } from './en'

export const languages = ['bs', 'en'] as const
export type Language = (typeof languages)[number]

const storageKey = 'xarp.language'

export function isLanguage(value: unknown): value is Language {
  return languages.includes(value as Language)
}

/** Remembered only for the sign-in page. After sign-in the language comes from the account. */
function remembered(): Language {
  try {
    const value = localStorage.getItem(storageKey)
    return isLanguage(value) ? value : 'bs'
  } catch {
    return 'bs'
  }
}

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
  try {
    localStorage.setItem(storageKey, language)
  } catch {
    // Private window: the choice is simply not remembered.
  }
})

void i18n.use(initReactI18next).init({
  lng: remembered(),
  fallbackLng: 'en',
  resources: { bs: { translation: bs }, en: { translation: en } },
  interpolation: { escapeValue: false }, // React escapes
})

export default i18n
