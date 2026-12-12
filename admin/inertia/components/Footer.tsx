import { usePage } from '@inertiajs/react'
import { useTranslation } from 'react-i18next'
import { UsePageProps } from '../../types/system'
import LanguageSelector from '~/components/LanguageSelector'

export default function Footer() {
  const { appVersion } = usePage().props as unknown as UsePageProps
  const { t } = useTranslation()
  return (
    <footer className="">
      <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-gray-900/10 py-4">
        <p className="text-sm/6 text-gray-600">{t('commandCenterVersion', { version: appVersion })}</p>
        <LanguageSelector />
      </div>
    </footer>
  )
}
