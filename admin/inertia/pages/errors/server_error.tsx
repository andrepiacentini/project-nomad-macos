import { useTranslation } from 'react-i18next'

export default function ServerError(props: { error: any }) {
  const { t } = useTranslation('home')
  return (
    <>
      <div className="container">
        <div className="title">{t('errors.serverErrorTitle')}</div>

        <span>{props.error.message}</span>
      </div>
    </>
  )
}