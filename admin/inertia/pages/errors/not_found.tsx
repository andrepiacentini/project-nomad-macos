import { useTranslation } from 'react-i18next'

export default function NotFound() {
  const { t } = useTranslation('home')
  return (
    <>
      <div className="container">
        <div className="title">{t('errors.notFoundTitle')}</div>

        <span>{t('errors.notFoundMessage')}</span>
      </div>
    </>
  )
}