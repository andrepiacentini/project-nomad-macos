import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import api from '~/lib/api'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import StyledTable from '~/components/StyledTable'
import SettingsLayout from '~/layouts/SettingsLayout'
import { Head } from '@inertiajs/react'
import { ListRemoteZimFilesResponse, RemoteZimFileEntry } from '../../../../types/zim'
import { formatBytes } from '~/lib/util'
import StyledButton from '~/components/StyledButton'
import { useModals } from '~/context/ModalContext'
import StyledModal from '~/components/StyledModal'
import { useNotifications } from '~/context/NotificationContext'
import useInternetStatus from '~/hooks/useInternetStatus'
import Alert from '~/components/Alert'
import useServiceInstalledStatus from '~/hooks/useServiceInstalledStatus'
import Input from '~/components/inputs/Input'
import { IconSearch, IconBooks, IconLanguage, IconCategory } from '@tabler/icons-react'
import useDebounce from '~/hooks/useDebounce'
import CategoryCard from '~/components/CategoryCard'
import TierSelectionModal from '~/components/TierSelectionModal'
import WikipediaSelector from '~/components/WikipediaSelector'
import StyledSectionHeader from '~/components/StyledSectionHeader'
import type { CategoryWithStatus, SpecTier } from '../../../../types/collections'
import useDownloads from '~/hooks/useDownloads'
import ActiveDownloads from '~/components/ActiveDownloads'
import { SERVICE_NAMES } from '../../../../constants/service_names'
import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { currentLocale } from '~/lib/i18n'

const CURATED_CATEGORIES_KEY = 'curated-categories'
const WIKIPEDIA_STATE_KEY = 'wikipedia-state'
const REMOTE_LANGUAGES_KEY = 'remote-zim-languages'
const LANGUAGE_STORAGE_KEY = 'nomad:kiwix-language'
const EXCLUSIVE_STORAGE_KEY = 'nomad:kiwix-language-only'
const REMOTE_CATEGORIES_KEY = 'remote-zim-categories'
const DEFAULT_LANGUAGE = 'eng'
const ALL_LANGUAGES = 'all'
const PAGE_SIZE = 24
const FLASH_DURATION_MS = 1800

// Readable names for the Kiwix catalog categories (brand names stay as-is; the rest are translated
// through CATEGORY_LABEL_KEYS at render time)
const CATEGORY_LABELS: Record<string, string> = {
  wikipedia: 'Wikipedia',
  wiktionary: 'Wiktionary',
  wikibooks: 'Wikibooks',
  wikiquote: 'Wikiquote',
  wikisource: 'Wikisource',
  wikiversity: 'Wikiversity',
  wikivoyage: 'Wikivoyage',
  wikinews: 'Wikinews',
  vikidia: 'Vikidia',
  stack_exchange: 'Stack Exchange',
  gutenberg: 'Project Gutenberg',
  iFixit: 'iFixit',
  devdocs: 'DevDocs',
  freecodecamp: 'freeCodeCamp',
  psiram: 'Psiram',
}
const CATEGORY_LABEL_KEYS: Record<string, string> = {
  ted: 'explorer.categories.ted',
  phet: 'explorer.categories.phet',
  mooc: 'explorer.categories.mooc',
  other: 'explorer.categories.other',
}
// Kiwix "flavours" of the same content, shown as a badge so near-identical rows can be told apart
// (label and hint are translated at render: explorer.flavours.<flavour>.label / .hint)
const FLAVOURS = new Set(['mini', 'nopic', 'maxi'])

const SELECT_CLASSES =
  'block rounded-md bg-white px-3 py-2 text-base text-gray-900 border border-gray-400 focus:outline focus:outline-2 focus:-outline-offset-2 focus:outline-primary sm:text-sm/6'

const categoryLabel = (name: string, t: TFunction) =>
  CATEGORY_LABEL_KEYS[name]
    ? t(CATEGORY_LABEL_KEYS[name])
    : (CATEGORY_LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' '))

export default function ZimRemoteExplorer() {
  const { t } = useTranslation('content')
  const queryClient = useQueryClient()
  const tableParentRef = useRef<HTMLDivElement>(null)

  const { openModal, closeAllModals } = useModals()
  const { addNotification } = useNotifications()
  const { isOnline } = useInternetStatus()
  const { isInstalled } = useServiceInstalledStatus(SERVICE_NAMES.KIWIX)
  const { debounce } = useDebounce()

  const [query, setQuery] = useState('')
  const [queryUI, setQueryUI] = useState('')

  // Kiwix catalog language (ISO 639-3), remembered in this browser
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem(LANGUAGE_STORAGE_KEY) || DEFAULT_LANGUAGE
    } catch {
      return DEFAULT_LANGUAGE
    }
  })

  // Kiwix catalog category ('' = all)
  const [category, setCategory] = useState('')

  // Hide multilingual collections (e.g. TED talks subtitled in many languages)
  const [exclusive, setExclusive] = useState(() => {
    try {
      return localStorage.getItem(EXCLUSIVE_STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  })

  const handleLanguageChange = (value: string) => {
    setLanguage(value)
    setCategory('') // categories differ per language
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, value)
    } catch {}
  }

  const handleExclusiveChange = (value: boolean) => {
    setExclusive(value)
    try {
      localStorage.setItem(EXCLUSIVE_STORAGE_KEY, String(value))
    } catch {}
  }

  const { data: languages } = useQuery({
    queryKey: [REMOTE_LANGUAGES_KEY],
    queryFn: () => api.listRemoteZimLanguages(),
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })

  const languageNames = useMemo(
    () => new Map((languages ?? []).map((l) => [l.code, l.name])),
    [languages]
  )
  const selectedLanguageName = languageNames.get(language) ?? language
  // "Only <language>" only makes sense for a single language
  const exclusiveActive = exclusive && language !== ALL_LANGUAGES

  const { data: remoteCategories } = useQuery({
    queryKey: [REMOTE_CATEGORIES_KEY, language, exclusiveActive],
    queryFn: () => api.listRemoteZimCategories({ lang: language, exclusive: exclusiveActive }),
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  })

  // Category/tier selection state
  const [tierModalOpen, setTierModalOpen] = useState(false)
  const [activeCategory, setActiveCategory] = useState<CategoryWithStatus | null>(null)

  // Wikipedia selection state
  const [selectedWikipedia, setSelectedWikipedia] = useState<string | null>(null)
  const [isSubmittingWikipedia, setIsSubmittingWikipedia] = useState(false)

  const debouncedSetQuery = debounce((val: string) => {
    setQuery(val)
  }, 400)

  // Fetch curated categories with tiers
  const { data: categories } = useQuery({
    queryKey: [CURATED_CATEGORIES_KEY],
    queryFn: () => api.listCuratedCategories(),
    refetchOnWindowFocus: false,
  })

  // Fetch Wikipedia options and state
  const { data: wikipediaState, isLoading: isLoadingWikipedia } = useQuery({
    queryKey: [WIKIPEDIA_STATE_KEY],
    queryFn: () => api.getWikipediaState(),
    refetchOnWindowFocus: false,
  })

  const { data: downloads, invalidate: invalidateDownloads } = useDownloads({
    filetype: 'zim',
    enabled: true,
  })

  const { data, fetchNextPage, isFetching, isFetchingNextPage, isLoading } =
    useInfiniteQuery<ListRemoteZimFilesResponse>({
      queryKey: ['remote-zim-files', query, language, category, exclusiveActive],
      queryFn: async ({ pageParam = 0 }) => {
        const pageParsed = parseInt((pageParam as number).toString(), 10)
        const start = isNaN(pageParsed) ? 0 : pageParsed * PAGE_SIZE
        const res = await api.listRemoteZimFiles({
          start,
          count: PAGE_SIZE,
          query: query || undefined,
          lang: language,
          category: category || undefined,
          exclusive: exclusiveActive,
        })
        if (!res) {
          throw new Error('Failed to fetch remote ZIM files.')
        }
        return res.data
      },
      initialPageParam: 0,
      getNextPageParam: (_lastPage, pages) => {
        if (!_lastPage.has_more) {
          return undefined // No more pages to fetch
        }
        return pages.length
      },
      refetchOnWindowFocus: false,
      placeholderData: keepPreviousData,
    })

  const flatData = useMemo(() => {
    const mapped = data?.pages.flatMap((page) => page.items) || []
    // remove items that are currently downloading
    return mapped.filter((item) => {
      const isDownloading = downloads?.some((download) => {
        const filename = item.download_url.split('/').pop()
        return filename && download.filepath.endsWith(filename)
      })
      return !isDownloading
    })
  }, [data, downloads])
  const hasMore = useMemo(() => data?.pages[data.pages.length - 1]?.has_more || false, [data])
  const totalCount = data?.pages[data.pages.length - 1]?.total_count ?? 0
  const loadedCount = data?.pages.reduce((sum, page) => sum + page.items.length, 0) ?? 0
  const nextBatchSize = Math.max(0, Math.min(PAGE_SIZE, totalCount - loadedCount))

  // Rows added by the last "load more", highlighted briefly so the eye finds where the new items start
  const [flashRange, setFlashRange] = useState<{ from: number; to: number } | null>(null)
  const [loadedNotice, setLoadedNotice] = useState('')
  const pendingFlashFrom = useRef<number | null>(null)

  const loadMore = useCallback(() => {
    if (isFetching || !hasMore) return
    pendingFlashFrom.current = flatData.length
    fetchNextPage()
  }, [isFetching, hasMore, flatData.length, fetchNextPage])

  useEffect(() => {
    if (isFetchingNextPage || pendingFlashFrom.current === null) return
    const from = pendingFlashFrom.current
    pendingFlashFrom.current = null
    if (flatData.length <= from) return

    setFlashRange({ from, to: flatData.length })
    setLoadedNotice(t('explorer.loadedMore', { count: flatData.length - from }))

    // Bring the first new row into view inside the table box (it matters for "Load more",
    // where the new rows land below the visible area)
    requestAnimationFrame(() => {
      const container = tableParentRef.current
      const firstNewRow = container?.querySelectorAll('tbody tr')[from] as HTMLElement | undefined
      if (!container || !firstNewRow) return
      const headerHeight = container.querySelector('thead')?.getBoundingClientRect().height ?? 0
      const offset = firstNewRow.getBoundingClientRect().top - container.getBoundingClientRect().top
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      container.scrollTo({
        top: container.scrollTop + offset - headerHeight - 8,
        behavior: reduceMotion ? 'auto' : 'smooth',
      })
    })
    const timer = setTimeout(() => setFlashRange(null), FLASH_DURATION_MS)
    return () => clearTimeout(timer)
  }, [isFetchingNextPage, flatData.length])

  // A new search or filter starts a fresh list: back to the top (otherwise the old scroll position
  // sits near the bottom and immediately loads more pages) and drop any pending highlight
  useEffect(() => {
    tableParentRef.current?.scrollTo({ top: 0 })
    pendingFlashFrom.current = null
    setFlashRange(null)
    setLoadedNotice('')
  }, [query, language, category, exclusiveActive])

  const fetchOnBottomReached = useCallback(
    (parentRef?: HTMLDivElement | null) => {
      if (parentRef) {
        const { scrollHeight, scrollTop, clientHeight } = parentRef
        //once the user has scrolled within 200px of the bottom of the table, fetch more data if we can
        if (scrollHeight - scrollTop - clientHeight < 200 && flatData.length > 0) {
          loadMore()
        }
      }
    },
    [loadMore, flatData.length]
  )

  const virtualizer = useVirtualizer({
    count: flatData.length,
    estimateSize: () => 48, // Estimate row height
    getScrollElement: () => tableParentRef.current,
    overscan: 5, // Number of items to render outside the visible area
  })

  //a check on mount and after a fetch to see if the table is already scrolled to the bottom and immediately needs to fetch more data
  useEffect(() => {
    fetchOnBottomReached(tableParentRef.current)
  }, [fetchOnBottomReached])

  async function confirmDownload(record: RemoteZimFileEntry) {
    openModal(
      <StyledModal
        title={t('explorer.confirmDownload.title')}
        onConfirm={() => {
          downloadFile(record)
          closeAllModals()
        }}
        onCancel={closeAllModals}
        open={true}
        confirmText={t('actions.download', { ns: 'common' })}
        cancelText={t('actions.cancel', { ns: 'common' })}
        confirmVariant="primary"
      >
        <p className="text-gray-700">
          <Trans
            t={t}
            i18nKey="explorer.confirmDownload.body"
            values={{ title: record.title }}
            components={{ strong: <strong /> }}
          />
        </p>
      </StyledModal>,
      'confirm-download-file-modal'
    )
  }

  async function downloadFile(record: RemoteZimFileEntry) {
    try {
      await api.downloadRemoteZimFile(record.download_url, {
        title: record.title,
        summary: record.summary,
        author: record.author,
        size_bytes: record.size_bytes,
      })
      invalidateDownloads()
    } catch (error) {
      console.error('Error downloading file:', error)
    }
  }

  // Category/tier handlers
  const handleCategoryClick = (category: CategoryWithStatus) => {
    if (!isOnline) return
    setActiveCategory(category)
    setTierModalOpen(true)
  }

  const handleTierSelect = async (category: CategoryWithStatus, tier: SpecTier) => {
    try {
      await api.downloadCategoryTier(category.slug, tier.slug)

      addNotification({
        message: t('explorer.notifications.tierDownloadStarted', {
          category: category.name,
          tier: tier.name,
        }),
        type: 'success',
      })
      invalidateDownloads()

      // Refresh categories to update the installed tier display
      queryClient.invalidateQueries({ queryKey: [CURATED_CATEGORIES_KEY] })
    } catch (error) {
      console.error('Error downloading tier resources:', error)
      addNotification({
        message: t('explorer.notifications.tierDownloadError'),
        type: 'error',
      })
    }
  }

  const closeTierModal = () => {
    setTierModalOpen(false)
    setActiveCategory(null)
  }

  // Wikipedia selection handlers
  const handleWikipediaSelect = (optionId: string) => {
    if (!isOnline) return
    setSelectedWikipedia(optionId)
  }

  const handleWikipediaSubmit = async () => {
    if (!selectedWikipedia) return

    setIsSubmittingWikipedia(true)
    try {
      const result = await api.selectWikipedia(selectedWikipedia)
      if (result?.success) {
        addNotification({
          message:
            selectedWikipedia === 'none'
              ? t('explorer.notifications.wikipediaRemoved')
              : t('explorer.notifications.wikipediaDownloadStarted'),
          type: 'success',
        })
        invalidateDownloads()
        queryClient.invalidateQueries({ queryKey: [WIKIPEDIA_STATE_KEY] })
        setSelectedWikipedia(null)
      } else {
        addNotification({
          message: result?.message || t('explorer.notifications.wikipediaChangeFailed'),
          type: 'error',
        })
      }
    } catch (error) {
      console.error('Error selecting Wikipedia:', error)
      addNotification({
        message: t('explorer.notifications.wikipediaChangeError'),
        type: 'error',
      })
    } finally {
      setIsSubmittingWikipedia(false)
    }
  }

  const refreshManifests = useMutation({
    mutationFn: () => api.refreshManifests(),
    onSuccess: () => {
      addNotification({
        message: t('explorer.notifications.collectionsRefreshed'),
        type: 'success',
      })
      queryClient.invalidateQueries({ queryKey: [CURATED_CATEGORIES_KEY] })
      queryClient.invalidateQueries({ queryKey: [WIKIPEDIA_STATE_KEY] })
    },
  })

  return (
    <SettingsLayout>
      <Head title={t('explorer.pageTitle')} />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6">
          <div className="flex justify-between items-center">
            <div className="flex flex-col">
              <h1 className="text-4xl font-semibold mb-2">{t('explorer.title')}</h1>
              <p className="text-gray-500">{t('explorer.subtitle')}</p>
            </div>
          </div>
          {!isOnline && (
            <Alert
              title={t('explorer.noInternet')}
              message=""
              type="warning"
              variant="solid"
              className="!mt-6"
            />
          )}
          {!isInstalled && (
            <Alert
              title={t('explorer.kiwixNotInstalled')}
              type="warning"
              variant="solid"
              className="!mt-6"
            />
          )}
          <div className="mt-8 mb-6 flex items-center justify-between">
            <StyledSectionHeader title={t('explorer.curatedContent')} className="!mb-0" />
            <StyledButton
              onClick={() => refreshManifests.mutate()}
              disabled={refreshManifests.isPending || !isOnline}
              icon="IconRefresh"
            >
              {t('explorer.forceRefresh')}
            </StyledButton>
          </div>
          
          {/* Wikipedia Selector */}
          {isLoadingWikipedia ? (
            <div className="mt-8 bg-white rounded-lg border border-gray-200 p-6">
              <div className="flex justify-center py-6">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-desert-green"></div>
              </div>
            </div>
          ) : wikipediaState && wikipediaState.options.length > 0 ? (
            <div className="mt-8 bg-white rounded-lg border border-gray-200 p-6">
              <WikipediaSelector
                options={wikipediaState.options}
                currentSelection={wikipediaState.currentSelection}
                selectedOptionId={selectedWikipedia}
                onSelect={handleWikipediaSelect}
                disabled={!isOnline}
                showSubmitButton
                onSubmit={handleWikipediaSubmit}
                isSubmitting={isSubmittingWikipedia}
              />
            </div>
          ) : null}

          {/* Tiered Category Collections */}
          <div className="flex items-center gap-3 mt-8 mb-4">
            <div className="w-10 h-10 rounded-full bg-white border border-gray-200 flex items-center justify-center shadow-sm">
              <IconBooks className="w-6 h-6 text-gray-700" />
            </div>
            <div>
              <h3 className="text-xl font-semibold text-gray-900">{t('explorer.additionalContent')}</h3>
              <p className="text-sm text-gray-500">{t('explorer.additionalContentSubtitle')}</p>
            </div>
          </div>
          {categories && categories.length > 0 ? (
            <>
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {categories.map((category) => (
                  <CategoryCard
                    key={category.slug}
                    category={category}
                    selectedTier={null}
                    onClick={handleCategoryClick}
                  />
                ))}
              </div>

              {/* Tier Selection Modal */}
              <TierSelectionModal
                isOpen={tierModalOpen}
                onClose={closeTierModal}
                category={activeCategory}
                selectedTierSlug={activeCategory?.installedTierSlug}
                onSelectTier={handleTierSelect}
              />
            </>
          ) : (
            <p className="text-gray-500 mt-4">{t('explorer.noCuratedCategories')}</p>
          )}
          <StyledSectionHeader title={t('explorer.browseLibrary')} className="mt-12 mb-4" />
          <div className="flex flex-wrap justify-start items-end gap-4 mt-4">
            <Input
              name="search"
              label=""
              placeholder={t('explorer.searchPlaceholder')}
              value={queryUI}
              onChange={(e) => {
                setQueryUI(e.target.value)
                debouncedSetQuery(e.target.value)
              }}
              className="w-1/3 min-w-64"
              leftIcon={<IconSearch className="w-5 h-5 text-gray-400" />}
            />
            <div className="flex items-center gap-2">
              <IconLanguage className="w-5 h-5 text-gray-400" aria-hidden="true" />
              <label htmlFor="kiwix-language" className="sr-only">
                {t('explorer.languageLabel')}
              </label>
              <select
                id="kiwix-language"
                value={language}
                onChange={(e) => handleLanguageChange(e.target.value)}
                className={SELECT_CLASSES}
              >
                <option value={ALL_LANGUAGES}>{t('explorer.allLanguages')}</option>
                {/* Keep the saved choice selectable while the list loads or if the catalog is unreachable */}
                {!languages?.some((l) => l.code === language) && language !== ALL_LANGUAGES && (
                  <option value={language}>{language}</option>
                )}
                {languages?.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.count})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <IconCategory className="w-5 h-5 text-gray-400" aria-hidden="true" />
              <label htmlFor="kiwix-category" className="sr-only">
                {t('explorer.categoryLabel')}
              </label>
              <select
                id="kiwix-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={SELECT_CLASSES}
              >
                <option value="">{t('explorer.allCategories')}</option>
                {category && !remoteCategories?.some((c) => c.name === category) && (
                  <option value={category}>{categoryLabel(category, t)}</option>
                )}
                {remoteCategories?.map((c) => (
                  <option key={c.name} value={c.name}>
                    {categoryLabel(c.name, t)} ({c.count})
                  </option>
                ))}
              </select>
            </div>
            {language !== ALL_LANGUAGES && (
              <label className="flex items-center gap-2 py-2 text-sm text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={exclusive}
                  onChange={(e) => handleExclusiveChange(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-400 accent-desert-green"
                />
                {t('explorer.onlyLanguage', { language: selectedLanguageName })}
                <span className="text-gray-400">{t('explorer.hideMultilingual')}</span>
              </label>
            )}
          </div>
          <div className="mt-3 text-sm text-gray-500" aria-live="polite">
            {isLoading ? (
              t('explorer.loadingCatalog')
            ) : (
              <Trans
                t={t}
                i18nKey={hasMore ? 'explorer.showingWithMore' : 'explorer.showing'}
                values={{ shown: flatData.length, total: totalCount }}
                components={{ strong: <strong className="text-gray-700" /> }}
              />
            )}
          </div>
          <StyledTable<RemoteZimFileEntry & { actions?: any }>
            data={flatData.map((i, idx) => {
              const row = virtualizer.getVirtualItems().find((v) => v.index === idx)
              return {
                ...i,
                height: `${row?.size || 48}px`, // Use the size from the virtualizer
                translateY: row?.start || 0,
              }
            })}
            ref={tableParentRef}
            loading={isLoading}
            noDataText={t('explorer.noResults')}
            rowClassName={(_record, index) =>
              flashRange && index >= flashRange.from && index < flashRange.to
                ? 'animate-row-flash motion-reduce:animate-none'
                : undefined
            }
            columns={[
              {
                accessor: 'title',
                title: t('explorer.columns.title'),
                render(record) {
                  const isMultilingual = record.languages.length > 1
                  const flavour = FLAVOURS.has(record.flavour)
                    ? {
                        label: t(`explorer.flavours.${record.flavour}.label`),
                        hint: t(`explorer.flavours.${record.flavour}.hint`),
                      }
                    : undefined
                  return (
                    <span className="flex items-center gap-2">
                      <span className="truncate">{record.title}</span>
                      {flavour && (
                        <span
                          className="shrink-0 rounded-full bg-desert-olive-lighter/40 px-2 py-0.5 text-xs font-medium text-desert-olive-dark"
                          title={flavour.hint}
                        >
                          {flavour.label}
                        </span>
                      )}
                      {isMultilingual && (
                        <span
                          className="shrink-0 rounded-full bg-desert-stone-lighter/40 px-2 py-0.5 text-xs font-medium text-desert-stone-dark"
                          title={record.languages.map((code) => languageNames.get(code) ?? code).join(', ')}
                        >
                          {t('explorer.multilingual', { count: record.languages.length })}
                        </span>
                      )}
                    </span>
                  )
                },
              },
              {
                accessor: 'author',
                title: t('explorer.columns.author'),
              },
              {
                accessor: 'summary',
                title: t('explorer.columns.summary'),
              },
              {
                accessor: 'updated',
                title: t('explorer.columns.updated'),
                render(record) {
                  return new Intl.DateTimeFormat(currentLocale(), {
                    dateStyle: 'medium',
                  }).format(new Date(record.updated))
                },
              },
              {
                accessor: 'size_bytes',
                title: t('explorer.columns.size'),
                render(record) {
                  return formatBytes(record.size_bytes)
                },
              },
              {
                accessor: 'actions',
                title: t('explorer.columns.actions'),
                render(record) {
                  return (
                    <div className="flex space-x-2">
                      <StyledButton
                        icon={'IconDownload'}
                        onClick={() => {
                          confirmDownload(record)
                        }}
                      >
                        {t('actions.download', { ns: 'common' })}
                      </StyledButton>
                    </div>
                  )
                },
              },
            ]}
            className="relative overflow-x-auto overflow-y-auto h-[600px] w-full mt-4"
            tableBodyStyle={{
              position: 'relative',
              height: `${virtualizer.getTotalSize()}px`,
            }}
            containerProps={{
              onScroll: (e) => fetchOnBottomReached(e.currentTarget as HTMLDivElement),
            }}
            compact
            rowLines
          />
          <div className="mt-3 flex min-h-10 items-center justify-center" aria-live="polite">
            {isFetchingNextPage ? (
              <div className="flex items-center gap-2 rounded-full bg-desert-sand px-4 py-2 text-sm text-desert-green-dark ring-1 ring-desert-tan-lighter">
                <span
                  className="h-4 w-4 animate-spin rounded-full border-2 border-desert-green border-t-transparent"
                  aria-hidden="true"
                />
                {t('explorer.loadingMore', { count: nextBatchSize })}
              </div>
            ) : hasMore ? (
              <StyledButton onClick={loadMore} icon="IconChevronDown" disabled={isFetching}>
                {t('explorer.loadMore', { count: nextBatchSize })}
              </StyledButton>
            ) : (
              <span className="text-sm text-gray-500">{flatData.length > 0 ? t('explorer.endOfList') : ''}</span>
            )}
            <span className="sr-only">{loadedNotice}</span>
          </div>
          <ActiveDownloads filetype="zim" withHeader />
        </main>
      </div>
    </SettingsLayout>
  )
}
