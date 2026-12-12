import { useEffect, useState } from 'react'
import { useTransmit } from 'react-adonis-transmit'
import { InstallActivityFeedProps } from '~/components/InstallActivityFeed'
import i18n from '~/lib/i18n'
import { BROADCAST_CHANNELS } from '../../constants/broadcast'

/**
 * Broadcasts carry no language, so the server sends `message_key` + `message_params` (keys of the
 * `activity` namespace) next to the English `message`, which stays as the fallback.
 */
function translateActivityMessage(data: any): string {
  if (data.message_key) {
    return String(
      i18n.t(`activity:${data.message_key}`, {
        ...(data.message_params ?? {}),
        defaultValue: data.message ?? '',
      })
    )
  }
  return data.message ?? i18n.t('activity:client.noMessage')
}

export default function useServiceInstallationActivity() {
  const { subscribe } = useTransmit()
  const [installActivity, setInstallActivity] = useState<InstallActivityFeedProps['activity']>([])

  useEffect(() => {
    const unsubscribe = subscribe(BROADCAST_CHANNELS.SERVICE_INSTALLATION, (data: any) => {
      setInstallActivity((prev) => [
        ...prev,
        {
          service_name: data.service_name ?? 'unknown',
          type: data.status ?? 'unknown',
          timestamp: new Date().toISOString(),
          message: translateActivityMessage(data),
        },
      ])
    })

    return () => {
      unsubscribe()
    }
  }, [])

  return installActivity
}
