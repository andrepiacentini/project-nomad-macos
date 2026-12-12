import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

/**
 * Interface languages. To add one: create inertia/locales/<code>/ with the same JSON files as `en`,
 * then add it here and to the backend (app/i18n/index.ts).
 */
export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
] as const

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code']

export const DEFAULT_LANGUAGE: SupportedLanguage = 'en'
export const LANGUAGE_STORAGE_KEY = 'nomad:ui-language'

// Every inertia/locales/<language>/<namespace>.json is bundled and registered automatically
const localeFiles = import.meta.glob<{ default: Record<string, unknown> }>('../locales/*/*.json', {
  eager: true,
})

const resources: Record<string, Record<string, Record<string, unknown>>> = {}
for (const [path, module] of Object.entries(localeFiles)) {
  const match = path.match(/\/locales\/([^/]+)\/([^/]+)\.json$/)
  if (!match) continue
  const [, language, namespace] = match
  resources[language] ??= {}
  resources[language][namespace] = module.default
}

/** Map whatever the browser reports ("pt", "pt-PT", "en-GB"...) to a supported language */
export function normalizeLanguage(code: string | undefined | null): SupportedLanguage {
  const lower = (code || '').toLowerCase()
  if (lower.startsWith('pt')) return 'pt-BR'
  return DEFAULT_LANGUAGE
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    supportedLngs: SUPPORTED_LANGUAGES.map((l) => l.code),
    fallbackLng: DEFAULT_LANGUAGE,
    defaultNS: 'common',
    ns: Object.keys(resources[DEFAULT_LANGUAGE] ?? { common: {} }),
    interpolation: { escapeValue: false }, // React already escapes
    returnNull: false,
    detection: {
      // Saved choice first, then the browser's language
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
      caches: ['localStorage'],
      convertDetectedLanguage: (code: string) => normalizeLanguage(code),
    },
    react: { useSuspense: false },
  })

// Keep <html lang> in sync for screen readers and the browser's own translation prompts
const syncHtmlLang = (language: string) => {
  if (typeof document !== 'undefined') document.documentElement.lang = language
}
syncHtmlLang(i18n.resolvedLanguage || DEFAULT_LANGUAGE)
i18n.on('languageChanged', syncHtmlLang)

/** Current interface language, always one of SUPPORTED_LANGUAGES */
export function currentLanguage(): SupportedLanguage {
  return normalizeLanguage(i18n.resolvedLanguage || i18n.language)
}

/** BCP 47 locale for Intl date/number formatting */
export function currentLocale(): string {
  return currentLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US'
}

export default i18n
