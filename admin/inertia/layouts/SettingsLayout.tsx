import {
  IconArrowBigUpLines,
  IconChartBar,
  IconDashboard,
  IconFolder,
  IconGavel,
  IconMapRoute,
  IconSettings,
  IconTerminal2,
  IconWand,
  IconWorldDownload,
  IconZoom
} from '@tabler/icons-react'
import { usePage } from '@inertiajs/react'
import StyledSidebar from '~/components/StyledSidebar'
import { getServiceLink } from '~/lib/navigation'
import useServiceInstalledStatus from '~/hooks/useServiceInstalledStatus'
import { SERVICE_NAMES } from '../../constants/service_names'
import { useTranslation } from 'react-i18next'
import { serviceDisplayName } from '~/lib/serviceText'

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { aiAssistantName } = usePage<{ aiAssistantName: string }>().props
  const aiAssistantInstallStatus = useServiceInstalledStatus(SERVICE_NAMES.OLLAMA)
  const { t } = useTranslation()

  const navigation = [
    ...(aiAssistantInstallStatus.isInstalled ? [{ name: serviceDisplayName(aiAssistantName), href: '/settings/models', icon: IconWand, current: false }] : []),
    { name: t('nav.apps'), href: '/settings/apps', icon: IconTerminal2, current: false },
    { name: t('nav.benchmark'), href: '/settings/benchmark', icon: IconChartBar, current: false },
    { name: t('nav.contentExplorer'), href: '/settings/zim/remote-explorer', icon: IconZoom, current: false },
    { name: t('nav.contentManager'), href: '/settings/zim', icon: IconFolder, current: false },
    { name: t('nav.collector'), href: '/settings/collector', icon: IconWorldDownload, current: false },
    { name: t('nav.mapsManager'), href: '/settings/maps', icon: IconMapRoute, current: false },
    {
      name: t('nav.serviceLogs'),
      href: getServiceLink('9999'),
      icon: IconDashboard,
      current: false,
      target: '_blank',
    },
    {
      name: t('nav.checkForUpdates'),
      href: '/settings/update',
      icon: IconArrowBigUpLines,
      current: false,
    },
    { name: t('nav.system'), href: '/settings/system', icon: IconSettings, current: false },
    { name: t('nav.legalNotices'), href: '/settings/legal', icon: IconGavel, current: false },
  ]

  return (
    <div className="min-h-screen flex flex-row bg-stone-50/90">
      <StyledSidebar title={t('nav.settings')} items={navigation} />
      {children}
    </div>
  )
}
