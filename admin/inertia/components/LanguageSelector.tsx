import { IconWorld } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import classNames from '~/lib/classNames'
import { currentLanguage, SUPPORTED_LANGUAGES } from '~/lib/i18n'

/** Interface language picker; the choice is saved in this browser (localStorage). */
export default function LanguageSelector({ className }: { className?: string }) {
  const { t, i18n } = useTranslation()

  return (
    <label className={classNames('inline-flex items-center gap-1.5 text-sm text-gray-600', className)}>
      <IconWorld className="size-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">{t('language.label')}</span>
      <select
        value={currentLanguage()}
        onChange={(e) => i18n.changeLanguage(e.target.value)}
        className="cursor-pointer rounded-md border border-gray-300 bg-white/80 py-1 pl-2 pr-7 text-sm text-gray-700 focus:outline focus:outline-2 focus:outline-desert-green"
      >
        {SUPPORTED_LANGUAGES.map((language) => (
          <option key={language.code} value={language.code}>
            {language.label}
          </option>
        ))}
      </select>
    </label>
  )
}
