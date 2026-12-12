import { Head } from '@inertiajs/react'
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import StyledTable from '~/components/StyledTable'
import SettingsLayout from '~/layouts/SettingsLayout'
import api from '~/lib/api'
import StyledButton from '~/components/StyledButton'
import { useModals } from '~/context/ModalContext'
import StyledModal from '~/components/StyledModal'
import useServiceInstalledStatus from '~/hooks/useServiceInstalledStatus'
import Alert from '~/components/Alert'
import { PartialZimFile, ZimFileWithMetadata } from '../../../../types/zim'
import { formatBytes } from '~/lib/util'
import { currentLocale } from '~/lib/i18n'
import { useNotifications } from '~/context/NotificationContext'
import { SERVICE_NAMES } from '../../../../constants/service_names'
import { useTranslation } from 'react-i18next'

export default function ZimPage() {
  const { t } = useTranslation('content')
  const queryClient = useQueryClient()
  const { openModal, closeAllModals } = useModals()
  const { addNotification } = useNotifications()
  const { isInstalled } = useServiceInstalledStatus(SERVICE_NAMES.KIWIX)
  const { data, isLoading } = useQuery<ZimFileWithMetadata[]>({
    queryKey: ['zim-files'],
    queryFn: getFiles,
  })

  async function getFiles() {
    const res = await api.listZimFiles()
    return res?.data.files ?? []
  }

  // Partial downloads (".zim.part"): refreshed every 5 s while one of them is downloading
  const { data: partialFiles, isLoading: partialLoading } = useQuery<PartialZimFile[]>({
    queryKey: ['zim-partial-files'],
    queryFn: async () => (await api.listPartialZimFiles())?.files ?? [],
    refetchInterval: (query) => (query.state.data?.some((f) => f.downloading) ? 5000 : false),
  })

  // A partial that leaves the list finished downloading (or was deleted): reload the finished files
  const previousPartialNames = useRef<string>('')
  useEffect(() => {
    if (!partialFiles) return
    const names = partialFiles.map((f) => f.name).sort().join('|')
    if (previousPartialNames.current && previousPartialNames.current !== names) {
      queryClient.invalidateQueries({ queryKey: ['zim-files'] })
    }
    previousPartialNames.current = names
  }, [partialFiles, queryClient])

  const resumePartialMutation = useMutation({
    mutationFn: async (file: PartialZimFile) => api.resumePartialZimFile(file.name),
    onSuccess: (res) => {
      addNotification({ type: 'success', message: res?.message || t('manager.partial.resumed') })
    },
    onError: (error: any) => {
      addNotification({
        type: 'error',
        message: error?.response?.data?.message || t('manager.partial.resumeFailed'),
      })
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['zim-partial-files'] })
    },
  })

  const deletePartialMutation = useMutation({
    mutationFn: async (file: PartialZimFile) => api.deletePartialZimFile(file.name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['zim-partial-files'] })
    },
  })

  function confirmDeletePartial(file: PartialZimFile) {
    openModal(
      <StyledModal
        title={t('manager.partial.confirmDelete.title')}
        onConfirm={() => {
          deletePartialMutation.mutateAsync(file)
          closeAllModals()
        }}
        onCancel={closeAllModals}
        open={true}
        confirmText={t('actions.delete', { ns: 'common' })}
        cancelText={t('actions.cancel', { ns: 'common' })}
        confirmVariant="danger"
      >
        <p className="text-gray-700">
          {t('manager.partial.confirmDelete.body', {
            name: file.name,
            size: formatBytes(file.size_bytes, 1),
          })}
        </p>
      </StyledModal>,
      'confirm-delete-partial-modal'
    )
  }

  async function confirmDeleteFile(file: ZimFileWithMetadata) {
    openModal(
      <StyledModal
        title={t('manager.confirmDelete.title')}
        onConfirm={() => {
          deleteFileMutation.mutateAsync(file)
          closeAllModals()
        }}
        onCancel={closeAllModals}
        open={true}
        confirmText={t('actions.delete', { ns: 'common' })}
        cancelText={t('actions.cancel', { ns: 'common' })}
        confirmVariant="danger"
      >
        <p className="text-gray-700">
          {t('manager.confirmDelete.body', { name: file.name })}
        </p>
      </StyledModal>,
      'confirm-delete-file-modal'
    )
  }

  const deleteFileMutation = useMutation({
    mutationFn: async (file: ZimFileWithMetadata) => api.deleteZimFile(file.name.replace('.zim', '')),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['zim-files'] })
    },
  })

  return (
    <SettingsLayout>
      <Head title={t('manager.pageTitle')} />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6">
          <div className="flex items-center justify-between">
            <div className="flex flex-col">
              <h1 className="text-4xl font-semibold mb-2">{t('manager.title')}</h1>
              <p className="text-gray-500">
                {t('manager.subtitle')}
              </p>
            </div>
          </div>
          {!isInstalled && (
            <Alert
              title={t('manager.kiwixNotInstalled')}
              type="warning"
              variant='solid'
              className="!mt-6"
            />
          )}
          <StyledTable<ZimFileWithMetadata & { actions?: any }>
            className="font-semibold mt-4"
            rowLines={true}
            loading={isLoading}
            compact
            columns={[
              {
                accessor: 'title',
                title: t('manager.columns.title'),
                render: (record) => (
                  <span className="font-medium">
                    {record.title || record.name}
                  </span>
                ),
              },
              {
                accessor: 'summary',
                title: t('manager.columns.summary'),
                render: (record) => (
                  <span className="text-gray-600 text-sm line-clamp-2">
                    {record.summary || '—'}
                  </span>
                ),
              },
              {
                accessor: 'size_bytes',
                title: t('manager.columns.size'),
                render: (record) => (
                  <span className="text-gray-700 text-sm whitespace-nowrap">
                    {record.size_bytes != null ? formatBytes(record.size_bytes, 1) : '—'}
                  </span>
                ),
              },
              {
                accessor: 'actions',
                title: t('manager.columns.actions'),
                render: (record) => (
                  <div className="flex space-x-2">
                    <StyledButton
                      variant="danger"
                      icon={'IconTrash'}
                      onClick={() => {
                        confirmDeleteFile(record)
                      }}
                    >
                      {t('actions.delete', { ns: 'common' })}
                    </StyledButton>
                  </div>
                ),
              },
            ]}
            data={data || []}
          />

          <div className="mt-12">
            <h2 className="text-2xl font-semibold mb-1">{t('manager.partial.title')}</h2>
            <p className="text-gray-500 text-sm max-w-3xl">{t('manager.partial.subtitle')}</p>
          </div>
          <StyledTable<PartialZimFile & { actions?: any }>
            className="font-semibold mt-4"
            rowLines={true}
            loading={partialLoading}
            compact
            noDataText={t('manager.partial.empty')}
            columns={[
              {
                accessor: 'name',
                title: t('manager.partial.columns.file'),
                render: (record) => <span className="font-medium break-all">{record.name}</span>,
              },
              {
                accessor: 'size_bytes',
                title: t('manager.partial.columns.downloaded'),
                render: (record) => (
                  <span className="text-gray-700 text-sm whitespace-nowrap">
                    {formatBytes(record.size_bytes, 1)}
                  </span>
                ),
              },
              {
                accessor: 'modified_at',
                title: t('manager.partial.columns.modified'),
                render: (record) => (
                  <span className="text-gray-600 text-sm whitespace-nowrap">
                    {new Date(record.modified_at).toLocaleString(currentLocale())}
                  </span>
                ),
              },
              {
                accessor: 'downloading',
                title: t('manager.partial.columns.status'),
                render: (record) =>
                  record.downloading ? (
                    <span className="inline-flex items-center rounded-md bg-desert-green/10 px-2 py-1 text-xs font-medium text-desert-green whitespace-nowrap">
                      {t('manager.partial.status.downloading', { progress: record.progress ?? 0 })}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 whitespace-nowrap">
                      {t('manager.partial.status.stopped')}
                    </span>
                  ),
              },
              {
                accessor: 'actions',
                title: t('manager.partial.columns.actions'),
                render: (record) => (
                  <div className="flex space-x-2" title={record.downloading ? t('manager.partial.deleteDisabled') : undefined}>
                    {!record.downloading && (
                      <StyledButton
                        variant="primary"
                        icon={'IconPlayerPlay'}
                        loading={resumePartialMutation.isPending && resumePartialMutation.variables?.name === record.name}
                        onClick={() => resumePartialMutation.mutate(record)}
                      >
                        {t('manager.partial.resume')}
                      </StyledButton>
                    )}
                    <StyledButton
                      variant="danger"
                      icon={'IconTrash'}
                      disabled={record.downloading}
                      onClick={() => confirmDeletePartial(record)}
                    >
                      {t('actions.delete', { ns: 'common' })}
                    </StyledButton>
                  </div>
                ),
              },
            ]}
            data={partialFiles || []}
          />
        </main>
      </div>
    </SettingsLayout>
  )
}
