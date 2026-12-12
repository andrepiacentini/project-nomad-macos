import { Head } from '@inertiajs/react'
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import SettingsLayout from '~/layouts/SettingsLayout'
import StyledTable from '~/components/StyledTable'
import StyledButton from '~/components/StyledButton'
import StyledModal from '~/components/StyledModal'
import Input from '~/components/inputs/Input'
import Switch from '~/components/inputs/Switch'
import Alert from '~/components/Alert'
import api from '~/lib/api'
import { formatBytes } from '~/lib/util'
import { currentLocale } from '~/lib/i18n'
import { getServiceLink } from '~/lib/navigation'
import { useModals } from '~/context/ModalContext'
import { useNotifications } from '~/context/NotificationContext'
import useServiceInstalledStatus from '~/hooks/useServiceInstalledStatus'
import { SERVICE_NAMES } from '../../../constants/service_names'
import type { ServiceSlim } from '../../../types/services'
import type { CollectorJob } from '../../../types/collector'

const LANGUAGES = ['por', 'eng', 'spa', 'fra', 'deu', 'ita'] as const

/** Default scope shown to the user: the start page's folder, as the server computes it */
function defaultScope(startUrl: string) {
  try {
    const url = new URL(startUrl)
    return `${url.origin}${url.pathname.replace(/[^/]*$/, '')}`
  } catch {
    return ''
  }
}

export default function CollectorPage() {
  const { t } = useTranslation('collector')
  const queryClient = useQueryClient()
  const { addNotification } = useNotifications()
  const { openModal, closeAllModals } = useModals()
  const { isInstalled: kiwixInstalled } = useServiceInstalledStatus(SERVICE_NAMES.KIWIX)

  const [startUrl, setStartUrl] = useState('')
  const [title, setTitle] = useState('')
  const [scope, setScope] = useState('')
  const [language, setLanguage] = useState<string>('por')
  const [maxDepth, setMaxDepth] = useState(2)
  const [maxPages, setMaxPages] = useState(300)
  const [delay, setDelay] = useState(1)
  const [downloadFiles, setDownloadFiles] = useState(true)
  const [downloadImages, setDownloadImages] = useState(true)
  const [maxFileMb, setMaxFileMb] = useState(200)
  const [maxFiles, setMaxFiles] = useState(0)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const scopePlaceholder = useMemo(() => defaultScope(startUrl), [startUrl])

  const { data: jobs, isLoading } = useQuery<CollectorJob[]>({
    queryKey: ['collector-jobs'],
    queryFn: () => api.listCollectorJobs(),
    refetchInterval: (query) =>
      query.state.data?.some((j) => j.state === 'active' || j.state === 'waiting') ? 3000 : false,
  })

  // Kiwix address, to open a finished collection
  const { data: services } = useQuery<ServiceSlim[] | undefined>({
    queryKey: ['installed-services'],
    queryFn: () => api.getSystemServices(),
  })
  const kiwixLink = useMemo(() => {
    const kiwix = services?.find((s) => s.service_name === SERVICE_NAMES.KIWIX)
    return kiwix?.ui_location ? getServiceLink(kiwix.ui_location) : null
  }, [services])

  const serverMessage = (error: any, fallback: string) =>
    error?.response?.data?.message ||
    error?.response?.data?.errors?.[0]?.message ||
    fallback

  const startMutation = useMutation({
    mutationFn: () =>
      api.startCollector({
        start_url: startUrl.trim(),
        title: title.trim(),
        ...(scope.trim() ? { scope: scope.trim() } : {}),
        language,
        max_depth: maxDepth,
        max_pages: maxPages,
        delay,
        download_files: downloadFiles,
        download_images: downloadImages,
        max_file_mb: maxFileMb,
        max_files: maxFiles,
      }),
    onSuccess: (res) => {
      addNotification({ type: 'success', message: res.message })
      setStartUrl('')
      setTitle('')
      setScope('')
      queryClient.invalidateQueries({ queryKey: ['collector-jobs'] })
    },
    onError: (error) => addNotification({ type: 'error', message: serverMessage(error, t('errors.start')) }),
  })

  const cancelMutation = useMutation({
    mutationFn: (job: CollectorJob) => api.cancelCollector(job.id),
    onSuccess: (res) => addNotification({ type: 'info', message: res.message }),
    onError: (error) => addNotification({ type: 'error', message: serverMessage(error, t('errors.generic')) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['collector-jobs'] }),
  })

  const removeMutation = useMutation({
    mutationFn: (job: CollectorJob) => api.removeCollector(job.id),
    onError: (error) => addNotification({ type: 'error', message: serverMessage(error, t('errors.generic')) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['collector-jobs'] }),
  })

  const canStart = /^https?:\/\/.+/i.test(startUrl.trim()) && title.trim().length > 0

  function showFailures(job: CollectorJob) {
    const failed = job.result?.failed ?? []
    openModal(
      <StyledModal
        title={t('failures.title', { count: failed.length })}
        open={true}
        onCancel={closeAllModals}
        cancelText={t('actions.close', { ns: 'common' })}
        confirmText=""
      >
        <p className="text-sm text-gray-600 mb-3">{t('failures.body')}</p>
        <ul className="max-h-80 overflow-y-auto text-left text-sm space-y-2">
          {failed.map((f) => (
            <li key={f.url} className="break-all">
              <span className="font-medium">{f.url}</span>
              <br />
              <span className="text-red-700">{f.error}</span>
            </li>
          ))}
        </ul>
      </StyledModal>,
      'collector-failures-modal'
    )
  }

  function statusBadge(job: CollectorJob) {
    const styles: Record<CollectorJob['state'], string> = {
      waiting: 'bg-gray-100 text-gray-700',
      active: 'bg-desert-green/10 text-desert-green',
      completed: 'bg-green-100 text-green-800',
      failed: 'bg-red-100 text-red-800',
      cancelled: 'bg-amber-100 text-amber-800',
    }
    const label =
      job.state === 'active' && job.progress
        ? t(`stages.${job.progress.stage}`)
        : t(`states.${job.state}`)
    return (
      <span className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap ${styles[job.state]}`}>
        {label}
      </span>
    )
  }

  return (
    <SettingsLayout>
      <Head title={t('pageTitle')} />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6">
          <h1 className="text-4xl font-semibold mb-2">{t('title')}</h1>
          <p className="text-gray-500 max-w-3xl">{t('subtitle')}</p>

          {!kiwixInstalled && (
            <Alert title={t('kiwixNotInstalled')} type="warning" variant="solid" className="!mt-6" />
          )}

          <section className="mt-8 rounded-lg border border-gray-200 bg-white p-6 shadow-sm max-w-4xl">
            <h2 className="text-xl font-semibold mb-4">{t('form.heading')}</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Input
                name="start_url"
                label={t('form.startUrl')}
                helpText={t('form.startUrlHelp')}
                placeholder="https://www.exemplo.com.br/p/biblioteca.html"
                value={startUrl}
                onChange={(e) => setStartUrl(e.target.value)}
                className="md:col-span-2"
                required
              />
              <Input
                name="title"
                label={t('form.title')}
                helpText={t('form.titleHelp')}
                placeholder={t('form.titlePlaceholder')}
                value={title}
                maxLength={80}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
              <Input
                name="scope"
                label={t('form.scope')}
                helpText={t('form.scopeHelp')}
                placeholder={scopePlaceholder || 'https://www.exemplo.com.br/p/'}
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              />
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <Switch
                checked={downloadFiles}
                onChange={setDownloadFiles}
                label={t('form.downloadFiles')}
                description={t('form.downloadFilesHelp')}
              />
              <Switch
                checked={downloadImages}
                onChange={setDownloadImages}
                label={t('form.downloadImages')}
                description={t('form.downloadImagesHelp')}
              />
            </div>

            <button
              type="button"
              className="mt-4 text-sm font-medium text-desert-green underline"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? t('form.hideAdvanced') : t('form.showAdvanced')}
            </button>

            {showAdvanced && (
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                <Input name="max_depth" type="number" min={0} max={5} label={t('form.maxDepth')} helpText={t('form.maxDepthHelp')}
                  value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value))} />
                <Input name="max_pages" type="number" min={1} max={2000} label={t('form.maxPages')}
                  value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
                <Input name="delay" type="number" min={0.5} max={10} step={0.5} label={t('form.delay')} helpText={t('form.delayHelp')}
                  value={delay} onChange={(e) => setDelay(Number(e.target.value))} />
                <Input name="max_file_mb" type="number" min={1} max={4000} label={t('form.maxFileMb')}
                  value={maxFileMb} onChange={(e) => setMaxFileMb(Number(e.target.value))} />
                <Input name="max_files" type="number" min={0} max={5000} label={t('form.maxFiles')} helpText={t('form.maxFilesHelp')}
                  value={maxFiles} onChange={(e) => setMaxFiles(Number(e.target.value))} />
                <label className="flex flex-col gap-1 text-sm font-medium text-gray-900">
                  {t('form.language')}
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal"
                  >
                    {LANGUAGES.map((code) => (
                      <option key={code} value={code}>
                        {new Intl.DisplayNames([currentLocale()], { type: 'language' }).of(code === 'por' ? 'pt' : code.slice(0, 2)) ?? code}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <p className="mt-6 text-xs text-gray-500 max-w-3xl">{t('form.notice')}</p>
            <div className="mt-4">
              <StyledButton
                variant="primary"
                icon="IconWorldDownload"
                disabled={!canStart}
                loading={startMutation.isPending}
                onClick={() => startMutation.mutate()}
              >
                {t('form.start')}
              </StyledButton>
            </div>
          </section>

          <h2 className="text-2xl font-semibold mt-12 mb-1">{t('jobs.heading')}</h2>
          <p className="text-gray-500 text-sm max-w-3xl">{t('jobs.subtitle')}</p>
          <StyledTable<CollectorJob & { actions?: any }>
            className="font-semibold mt-4"
            rowLines={true}
            loading={isLoading}
            compact
            noDataText={t('jobs.empty')}
            columns={[
              {
                accessor: 'params',
                title: t('jobs.columns.collection'),
                render: (job) => (
                  <div className="flex flex-col">
                    <span className="font-medium">{job.params.title}</span>
                    <span className="text-xs text-gray-500 break-all">{job.params.start_url}</span>
                    <span className="text-xs text-gray-400">
                      {new Date(job.created_at).toLocaleString(currentLocale())}
                    </span>
                  </div>
                ),
              },
              {
                accessor: 'state',
                title: t('jobs.columns.status'),
                render: (job) => statusBadge(job),
              },
              {
                accessor: 'progress',
                title: t('jobs.columns.details'),
                render: (job) => {
                  if (job.state === 'completed' && job.result) {
                    return (
                      <div className="text-sm text-gray-700">
                        <div>{t('jobs.summary', { pages: job.result.pages, files: job.result.files, images: job.result.images })}</div>
                        <div className="text-xs text-gray-500 break-all">
                          {job.result.zim_name} · {formatBytes(job.result.size, 1)}
                        </div>
                        {job.result.failed.length > 0 && (
                          <button type="button" className="text-xs text-amber-700 underline" onClick={() => showFailures(job)}>
                            {t('jobs.failedCount', { count: job.result.failed.length })}
                          </button>
                        )}
                      </div>
                    )
                  }
                  if (job.state === 'failed') {
                    return <span className="text-sm text-red-700 break-all">{job.error}</span>
                  }
                  if (job.state === 'active' && job.progress) {
                    return (
                      <div className="text-sm text-gray-700">
                        <div>{t('jobs.summary', { pages: job.progress.pages, files: job.progress.files, images: job.progress.images })}</div>
                        <div className="text-xs text-gray-500 break-all line-clamp-1">{job.progress.current}</div>
                      </div>
                    )
                  }
                  return <span className="text-sm text-gray-400">—</span>
                },
              },
              {
                accessor: 'actions',
                title: t('jobs.columns.actions'),
                render: (job) => (
                  <div className="flex flex-wrap gap-2">
                    {job.state === 'completed' && job.result && kiwixLink && (
                      <StyledButton
                        variant="primary"
                        icon="IconExternalLink"
                        onClick={() =>
                          window.open(`${kiwixLink.replace(/\/$/, '')}/content/${job.result!.zim_name.replace(/\.zim$/, '')}`, '_blank')
                        }
                      >
                        {t('jobs.open')}
                      </StyledButton>
                    )}
                    {(job.state === 'active' || job.state === 'waiting') && (
                      <StyledButton
                        variant="danger"
                        icon="IconPlayerStop"
                        loading={cancelMutation.isPending && cancelMutation.variables?.id === job.id}
                        onClick={() => cancelMutation.mutate(job)}
                      >
                        {t('actions.cancel', { ns: 'common' })}
                      </StyledButton>
                    )}
                    {(job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') && (
                      <StyledButton
                        variant="secondary"
                        icon="IconX"
                        loading={removeMutation.isPending && removeMutation.variables?.id === job.id}
                        onClick={() => removeMutation.mutate(job)}
                      >
                        {t('jobs.remove')}
                      </StyledButton>
                    )}
                  </div>
                ),
              },
            ]}
            data={jobs || []}
          />
        </main>
      </div>
    </SettingsLayout>
  )
}
