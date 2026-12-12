import {
  ListRemoteZimFilesResponse,
  RawRemoteZimFileEntry,
  RemoteZimFileEntry,
  RemoteZimCategory,
  RemoteZimLanguage,
  PartialZimFile,
} from '../../types/zim.js'
import axios from 'axios'
import { XMLParser } from 'fast-xml-parser'
import { isRawListRemoteZimFilesResponse, isRawRemoteZimFileEntry } from '../../util/zim.js'
import logger from '@adonisjs/core/services/logger'
import { DockerService } from './docker_service.js'
import { inject } from '@adonisjs/core'
import {
  deleteFileIfExists,
  ensureDirectoryExists,
  getFileStatsIfExists,
  listDirectoryContents,
  ZIM_STORAGE_PATH,
} from '../utils/fs.js'
import { basename, join, resolve, sep } from 'path'
import { QueueService } from './queue_service.js'
import { RunDownloadJobParams, WikipediaOption, WikipediaState } from '../../types/downloads.js'
import vine from '@vinejs/vine'
import { wikipediaOptionsFileSchema } from '#validators/curated_collections'
import WikipediaSelection from '#models/wikipedia_selection'
import InstalledResource from '#models/installed_resource'
import { RunDownloadJob } from '#jobs/run_download_job'
import { SERVICE_NAMES } from '../../constants/service_names.js'
import { CollectionManifestService } from './collection_manifest_service.js'
import type { CategoryWithStatus } from '../../types/collections.js'
import { t } from '../utils/i18n.js'

const ZIM_MIME_TYPES = ['application/x-zim', 'application/x-openzim', 'application/octet-stream']
// library.kiwix.org serves the OPDS catalog to scripts; browse.library.kiwix.org now answers with a
// browser "Access confirmation" page, which broke the remote explorer.
const KIWIX_CATALOG_BASE_URL = 'https://library.kiwix.org/catalog/v2'
const DEFAULT_REMOTE_LANGUAGE = 'eng'
const REMOTE_LANGUAGES_TTL_MS = 24 * 60 * 60 * 1000
let remoteLanguagesCache: { fetchedAt: number; languages: RemoteZimLanguage[] } | null = null
const REMOTE_CATALOG_TTL_MS = 6 * 60 * 60 * 1000
// A catalog entry plus the fields used only for searching
type CatalogEntry = RemoteZimFileEntry & { name: string; tags: string }
// Entries the catalog leaves uncategorized are grouped as "other"
const categoryOf = (entry: { category: string }) => entry.category || 'other'
const remoteCatalogCache = new Map<string, { fetchedAt: number; entries: CatalogEntry[] }>()
// Concurrent callers for the same language share one catalog request
const remoteCatalogInflight = new Map<string, Promise<CatalogEntry[]>>()

const WIKIPEDIA_OPTIONS_URL = 'https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/collections/wikipedia.json'

@inject()
export class ZimService {
  constructor(private dockerService: DockerService) { }

  async list() {
    const dirPath = join(process.cwd(), ZIM_STORAGE_PATH)
    await ensureDirectoryExists(dirPath)

    const all = await listDirectoryContents(dirPath)
    const zimEntries = all.filter((item) => item.type === 'file' && item.name.endsWith('.zim'))
    const files = await Promise.all(
      zimEntries.map(async (item) => {
        const stats = await getFileStatsIfExists(join(dirPath, item.name))
        return { ...item, size_bytes: stats ? Number(stats.size) : null }
      })
    )

    return {
      files,
    }
  }

  /**
   * ".zim.part" files: downloads still running, and downloads that stopped (admin restarted, network
   * failure, job gave up) and left their partial data behind. See doResumableDownload.
   */
  async listPartial(): Promise<{ files: PartialZimFile[] }> {
    const dirPath = join(process.cwd(), ZIM_STORAGE_PATH)
    await ensureDirectoryExists(dirPath)

    const all = await listDirectoryContents(dirPath)
    const partEntries = all.filter((item) => item.type === 'file' && item.name.endsWith('.zim.part'))
    if (partEntries.length === 0) return { files: [] }

    const jobsByPartName = await this.activeDownloadJobsByPartName()
    const files = await Promise.all(
      partEntries.map(async (item) => {
        const stats = await getFileStatsIfExists(join(dirPath, item.name))
        const job = jobsByPartName.get(item.name)
        return {
          name: item.name,
          size_bytes: stats ? Number(stats.size) : 0,
          modified_at: stats ? new Date(stats.modifiedTime).toISOString() : new Date(0).toISOString(),
          downloading: Boolean(job),
          progress: job ? job.progress : null,
        }
      })
    )
    files.sort((a, b) => a.name.localeCompare(b.name))
    return { files }
  }

  /** Deletes a stopped partial download. Refuses while its download job is still waiting or running. */
  async deletePartial(file: string): Promise<void> {
    const fileName = file.endsWith('.zim.part') ? file : `${file.replace(/\.zim$/, '')}.zim.part`

    const basePath = resolve(join(process.cwd(), ZIM_STORAGE_PATH))
    const fullPath = resolve(join(basePath, fileName))
    // Prevent path traversal — resolved path must stay within the storage directory
    if (!fullPath.startsWith(basePath + sep)) {
      throw new Error('Invalid filename')
    }

    if (!(await getFileStatsIfExists(fullPath))) {
      throw new Error('not_found')
    }
    if ((await this.activeDownloadJobsByPartName()).has(fileName)) {
      throw new Error('download_in_progress')
    }

    await deleteFileIfExists(fullPath)
  }

  /**
   * Resumes a stopped partial download from where it stopped (HTTP Range, see doResumableDownload).
   * The source URL comes from the download's failed job, still kept in the queue; failing that, from the
   * Kiwix catalog.
   */
  async resumePartial(file: string): Promise<{ filename: string }> {
    const fileName = file.endsWith('.zim.part') ? file : `${file.replace(/\.zim$/, '')}.zim.part`
    const finalName = fileName.replace(/\.part$/, '')

    const basePath = resolve(join(process.cwd(), ZIM_STORAGE_PATH))
    const fullPath = resolve(join(basePath, fileName))
    if (!fullPath.startsWith(basePath + sep)) {
      throw new Error('Invalid filename')
    }
    if (!(await getFileStatsIfExists(fullPath))) {
      throw new Error('not_found')
    }
    if ((await this.activeDownloadJobsByPartName()).has(fileName)) {
      throw new Error('download_in_progress')
    }

    const queue = new QueueService().getQueue(RunDownloadJob.queue)
    const oldJob = (await queue.getJobs(['failed', 'completed'])).find(
      (job) => job.data?.filepath && basename(job.data.filepath) === finalName
    )

    let params: RunDownloadJobParams
    if (oldJob) {
      params = { ...(oldJob.data as RunDownloadJobParams) }
      // Free the URL's fixed job id for the new job
      await oldJob.remove()
    } else {
      const url = await this.findKiwixDownloadUrl(finalName)
      if (!url) throw new Error('source_unknown')
      const parsed = CollectionManifestService.parseZimFilename(finalName)
      params = {
        url,
        filepath: join(process.cwd(), ZIM_STORAGE_PATH, finalName),
        timeout: 30000,
        allowedMimeTypes: ZIM_MIME_TYPES,
        filetype: 'zim',
        resourceMetadata: parsed
          ? { resource_id: parsed.resource_id, version: parsed.version, collection_ref: null }
          : undefined,
      }
    }
    // Never start over: keep the bytes already downloaded
    params.forceNew = false

    const result = await RunDownloadJob.dispatch(params)
    if (!result?.job) throw new Error('Failed to dispatch download job')
    logger.info(`[ZimService] Resumed partial download ${fileName} from ${params.url}`)
    return { filename: finalName }
  }

  /** Looks a ZIM file name up in the Kiwix catalog and returns its download URL */
  private async findKiwixDownloadUrl(fileName: string): Promise<string | null> {
    const parsed = CollectionManifestService.parseZimFilename(fileName)
    if (!parsed) return null
    // Catalog names leave the flavour out: wikipedia_pt_all_maxi_2026-05.zim is listed as wikipedia_pt_all
    const names = [...new Set([parsed.resource_id, parsed.resource_id.replace(/_(maxi|mini|nopic)$/, '')])]
    const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const name of names) {
      try {
        const res = await axios.get(`${KIWIX_CATALOG_BASE_URL}/entries`, {
          params: { name, count: 50 },
          responseType: 'text',
          timeout: 15000,
        })
        const match = String(res.data).match(new RegExp(`href="(https?://[^"]*/${escaped})\\.meta4"`))
        if (match) return match[1]
      } catch (error) {
        logger.warn(`[ZimService] Catalog lookup for ${name} failed: ${error.message}`)
      }
    }
    return null
  }

  /** Waiting/running ZIM download jobs, keyed by the name of the ".zim.part" file they write */
  private async activeDownloadJobsByPartName(): Promise<Map<string, { progress: number }>> {
    const queue = new QueueService().getQueue(RunDownloadJob.queue)
    const jobs = await queue.getJobs(['waiting', 'active', 'delayed'])
    const map = new Map<string, { progress: number }>()
    for (const job of jobs) {
      const filepath: string | undefined = job.data?.filepath
      if (!filepath || !filepath.endsWith('.zim')) continue
      const progress = Number.parseInt(String(job.progress ?? 0), 10)
      map.set(`${basename(filepath)}.part`, { progress: Number.isFinite(progress) ? progress : 0 })
    }
    return map
  }

  async listRemote({
    start,
    count,
    query,
    lang = DEFAULT_REMOTE_LANGUAGE,
    category,
    exclusive = false,
  }: {
    start: number
    count: number
    query?: string
    /** ISO 639-3 code(s), comma separated, or "all" for no language filter */
    lang?: string
    /** Kiwix catalog category (e.g. "wikipedia", "ted") */
    category?: string
    /** Only entries whose sole language is `lang` (hides multilingual collections) */
    exclusive?: boolean
  }): Promise<ListRemoteZimFilesResponse> {
    const matches = await this.filterRemoteCatalog({ lang, exclusive, category, query })

    // Strip the search-only fields from the response
    const items: RemoteZimFileEntry[] = matches
      .slice(start, start + count)
      .map(({ name: _name, tags: _tags, ...entry }) => entry)

    return {
      items,
      has_more: start + count < matches.length,
      total_count: matches.length,
    }
  }

  /**
   * Categories present in the catalog for a language, with how many entries each has.
   * `exclusive` counts only single-language entries, matching listRemote's filter.
   */
  async listRemoteCategories({
    lang = DEFAULT_REMOTE_LANGUAGE,
    exclusive = false,
  }: {
    lang?: string
    exclusive?: boolean
  }): Promise<RemoteZimCategory[]> {
    const counts = new Map<string, number>()
    for (const entry of await this.filterRemoteCatalog({ lang, exclusive })) {
      const key = categoryOf(entry)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, entryCount]) => ({ name, count: entryCount }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }

  /**
   * The catalog for a language, minus files already on disk (or being downloaded), narrowed by the
   * optional filters. listRemote and listRemoteCategories share it so their counts always agree.
   */
  private async filterRemoteCatalog({
    lang,
    exclusive = false,
    category,
    query,
  }: {
    lang: string
    exclusive?: boolean
    category?: string
    query?: string
  }): Promise<CatalogEntry[]> {
    const catalog = await this.getRemoteCatalog(lang)
    const existing = await this.list()
    const existingKeys = new Set(existing.files.map((file) => file.name))
    const needle = query?.trim().toLowerCase()

    return catalog.filter((entry) => {
      if (existingKeys.has(entry.file_name)) return false
      if (exclusive && lang !== 'all' && !(entry.languages.length === 1 && entry.languages[0] === lang)) {
        return false
      }
      if (category && categoryOf(entry) !== category) return false
      if (needle) {
        const haystack = `${entry.title} ${entry.summary} ${entry.name} ${entry.author} ${entry.tags}`.toLowerCase()
        if (!haystack.includes(needle)) return false
      }
      return true
    })
  }

  /**
   * Every catalog entry for a language, fetched in one request (count=-1) and cached for a few hours.
   * The catalog is small (a few thousand entries at most), so search, category and paging run locally:
   * this keeps counts exact and allows filters the catalog can't do (e.g. single-language only).
   */
  private async getRemoteCatalog(lang: string): Promise<CatalogEntry[]> {
    const cached = remoteCatalogCache.get(lang)
    if (cached && Date.now() - cached.fetchedAt < REMOTE_CATALOG_TTL_MS) {
      return cached.entries
    }

    const inflight = remoteCatalogInflight.get(lang)
    if (inflight) return inflight

    const request = this.fetchRemoteCatalog(lang, cached?.entries).finally(() => {
      remoteCatalogInflight.delete(lang)
    })
    remoteCatalogInflight.set(lang, request)
    return request
  }

  private async fetchRemoteCatalog(lang: string, stale?: CatalogEntry[]): Promise<CatalogEntry[]> {
    try {
      const res = await axios.get(`${KIWIX_CATALOG_BASE_URL}/entries`, {
        params: {
          count: -1,
          ...(lang !== 'all' ? { lang } : {}),
        },
        responseType: 'text',
      })

      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '',
        textNodeName: '#text',
        // Keep values such as titles ("1984") and language codes as strings
        parseTagValue: false,
      })
      const result = parser.parse(res.data)

      if (!isRawListRemoteZimFilesResponse(result)) {
        throw new Error('Invalid response format from remote library')
      }

      const rawEntries = result.feed.entry
        ? Array.isArray(result.feed.entry)
          ? result.feed.entry
          : [result.feed.entry]
        : []

      const entries = rawEntries
        .filter((entry: any) => isRawRemoteZimFileEntry(entry))
        .map((entry: RawRemoteZimFileEntry) => this.toCatalogEntry(entry))
        .filter((entry): entry is CatalogEntry => entry !== null)

      remoteCatalogCache.set(lang, { fetchedAt: Date.now(), entries })
      return entries
    } catch (error) {
      logger.error(`[ZimService] Failed to fetch Kiwix catalog (${lang}): ${error instanceof Error ? error.message : error}`)
      if (stale) return stale
      throw error
    }
  }

  private toCatalogEntry(entry: RawRemoteZimFileEntry): CatalogEntry | null {
    const links = Array.isArray(entry.link) ? entry.link : [entry.link]
    const downloadLink = links.find((link: any) => {
      return (
        typeof link === 'object' &&
        'rel' in link &&
        'length' in link &&
        'href' in link &&
        'type' in link &&
        link.type === 'application/x-zim'
      )
    })

    if (!downloadLink) {
      return null
    }

    // downloadLink['href'] will end with .meta4, we need to remove that to get the actual download URL
    const download_url = downloadLink['href'].substring(0, downloadLink['href'].length - 6)
    const file_name = download_url.split('/').pop() || `${entry.title}.zim`
    const sizeBytes = parseInt(downloadLink['length'], 10)

    return {
      id: String(entry.id),
      title: String(entry.title),
      updated: String(entry.updated),
      summary: String(entry.summary ?? ''),
      size_bytes: sizeBytes || 0,
      download_url: download_url,
      author: String(entry.author?.name ?? ''),
      file_name: file_name,
      languages: String(entry.language ?? '')
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean),
      category: String(entry.category ?? ''),
      flavour: String(entry.flavour ?? ''),
      name: String(entry.name ?? ''),
      tags: String(entry.tags ?? ''),
    }
  }

  /**
   * Languages that have at least one ZIM in the Kiwix catalog, sorted by name.
   * Cached in memory for a day; a stale cache is served if the catalog can't be reached.
   */
  async listRemoteLanguages(): Promise<RemoteZimLanguage[]> {
    if (remoteLanguagesCache && Date.now() - remoteLanguagesCache.fetchedAt < REMOTE_LANGUAGES_TTL_MS) {
      return remoteLanguagesCache.languages
    }

    try {
      const res = await axios.get(`${KIWIX_CATALOG_BASE_URL}/languages`, { responseType: 'text' })
      const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' })
      const entries = parser.parse(res.data)?.feed?.entry
      const list: any[] = entries ? (Array.isArray(entries) ? entries : [entries]) : []

      const languages = list
        .map((entry) => ({
          code: String(entry['dc:language'] ?? ''),
          name: String(entry.title ?? ''),
          count: Number(entry['thr:count'] ?? 0),
        }))
        // Keep single ISO 639-3 codes only (the catalog also lists combined ones like "eng,fra")
        .filter((lang) => /^[a-z]{3}$/.test(lang.code) && lang.name && lang.count > 0)
        .sort((a, b) => a.name.localeCompare(b.name))

      if (languages.length === 0) {
        throw new Error('Kiwix catalog returned no languages')
      }

      remoteLanguagesCache = { fetchedAt: Date.now(), languages }
      return languages
    } catch (error) {
      logger.error(`[ZimService] Failed to fetch Kiwix catalog languages: ${error instanceof Error ? error.message : error}`)
      if (remoteLanguagesCache) return remoteLanguagesCache.languages
      throw error
    }
  }

  async downloadRemote(url: string): Promise<{ filename: string; jobId?: string }> {
    const parsed = new URL(url)
    if (!parsed.pathname.endsWith('.zim')) {
      throw new Error(`Invalid ZIM file URL: ${url}. URL must end with .zim`)
    }

    const existing = await RunDownloadJob.getByUrl(url)
    if (existing) {
      throw new Error('A download for this URL is already in progress')
    }

    // Extract the filename from the URL
    const filename = url.split('/').pop()
    if (!filename) {
      throw new Error('Could not determine filename from URL')
    }

    const filepath = join(process.cwd(), ZIM_STORAGE_PATH, filename)

    // Parse resource metadata for the download job
    const parsedFilename = CollectionManifestService.parseZimFilename(filename)
    const resourceMetadata = parsedFilename
      ? { resource_id: parsedFilename.resource_id, version: parsedFilename.version, collection_ref: null }
      : undefined

    // Dispatch a background download job
    const result = await RunDownloadJob.dispatch({
      url,
      filepath,
      timeout: 30000,
      allowedMimeTypes: ZIM_MIME_TYPES,
      forceNew: true,
      filetype: 'zim',
      resourceMetadata,
    })

    if (!result || !result.job) {
      throw new Error('Failed to dispatch download job')
    }

    logger.info(`[ZimService] Dispatched background download job for ZIM file: ${filename}`)

    return {
      filename,
      jobId: result.job.id,
    }
  }

  async listCuratedCategories(): Promise<CategoryWithStatus[]> {
    const manifestService = new CollectionManifestService()
    return manifestService.getCategoriesWithStatus()
  }

  async downloadCategoryTier(categorySlug: string, tierSlug: string): Promise<string[] | null> {
    const manifestService = new CollectionManifestService()
    const spec = await manifestService.getSpecWithFallback<import('../../types/collections.js').ZimCategoriesSpec>('zim_categories')
    if (!spec) {
      throw new Error('Could not load ZIM categories spec')
    }

    const category = spec.categories.find((c) => c.slug === categorySlug)
    if (!category) {
      throw new Error(`Category not found: ${categorySlug}`)
    }

    const tier = category.tiers.find((t) => t.slug === tierSlug)
    if (!tier) {
      throw new Error(`Tier not found: ${tierSlug}`)
    }

    const allResources = CollectionManifestService.resolveTierResources(tier, category.tiers)

    // Filter out already installed
    const installed = await InstalledResource.query().where('resource_type', 'zim')
    const installedIds = new Set(installed.map((r) => r.resource_id))
    const toDownload = allResources.filter((r) => !installedIds.has(r.id))

    if (toDownload.length === 0) return null

    const downloadFilenames: string[] = []

    for (const resource of toDownload) {
      const existingJob = await RunDownloadJob.getByUrl(resource.url)
      if (existingJob) {
        logger.warn(`[ZimService] Download already in progress for ${resource.url}, skipping.`)
        continue
      }

      const filename = resource.url.split('/').pop()
      if (!filename) continue

      downloadFilenames.push(filename)
      const filepath = join(process.cwd(), ZIM_STORAGE_PATH, filename)

      await RunDownloadJob.dispatch({
        url: resource.url,
        filepath,
        timeout: 30000,
        allowedMimeTypes: ZIM_MIME_TYPES,
        forceNew: true,
        filetype: 'zim',
        resourceMetadata: {
          resource_id: resource.id,
          version: resource.version,
          collection_ref: categorySlug,
        },
      })
    }

    return downloadFilenames.length > 0 ? downloadFilenames : null
  }

  async downloadRemoteSuccessCallback(urls: string[], restart = true) {
    // Check if any URL is a Wikipedia download and handle it
    for (const url of urls) {
      if (url.includes('wikipedia_en_')) {
        await this.onWikipediaDownloadComplete(url, true)
      }
    }

    if (restart) {
      // Check if there are any remaining ZIM download jobs before restarting
      const { QueueService } = await import('./queue_service.js')
      const queueService = new QueueService()
      const queue = queueService.getQueue('downloads')

      // Get all active and waiting jobs
      const [activeJobs, waitingJobs] = await Promise.all([
        queue.getActive(),
        queue.getWaiting(),
      ])

      // Filter out completed jobs (progress === 100) to avoid race condition
      // where this job itself is still in the active queue
      const activeIncompleteJobs = activeJobs.filter((job) => {
        const progress = typeof job.progress === 'number' ? job.progress : 0
        return progress < 100
      })

      // Check if any remaining incomplete jobs are ZIM downloads
      const allJobs = [...activeIncompleteJobs, ...waitingJobs]
      const hasRemainingZimJobs = allJobs.some((job) => job.data.filetype === 'zim')

      if (hasRemainingZimJobs) {
        logger.info('[ZimService] Skipping container restart - more ZIM downloads pending')
      } else {
        // Restart KIWIX container to pick up new ZIM file
        logger.info('[ZimService] No more ZIM downloads pending - restarting KIWIX container')
        await this.dockerService
          .affectContainer(SERVICE_NAMES.KIWIX, 'restart')
          .catch((error) => {
            logger.error(`[ZimService] Failed to restart KIWIX container:`, error) // Don't stop the download completion, just log the error.
          })
      }
    }

    // Create InstalledResource entries for downloaded files
    for (const url of urls) {
      // Skip Wikipedia files (managed separately)
      if (url.includes('wikipedia_en_')) continue

      const filename = url.split('/').pop()
      if (!filename) continue

      const parsed = CollectionManifestService.parseZimFilename(filename)
      if (!parsed) continue

      const filepath = join(process.cwd(), ZIM_STORAGE_PATH, filename)
      const stats = await getFileStatsIfExists(filepath)

      try {
        const { DateTime } = await import('luxon')
        await InstalledResource.updateOrCreate(
          { resource_id: parsed.resource_id, resource_type: 'zim' },
          {
            version: parsed.version,
            url: url,
            file_path: filepath,
            file_size_bytes: stats ? Number(stats.size) : null,
            installed_at: DateTime.now(),
          }
        )
        logger.info(`[ZimService] Created InstalledResource entry for: ${parsed.resource_id}`)
      } catch (error) {
        logger.error(`[ZimService] Failed to create InstalledResource for ${filename}:`, error)
      }
    }
  }

  async delete(file: string): Promise<void> {
    let fileName = file
    if (!fileName.endsWith('.zim')) {
      fileName += '.zim'
    }

    const basePath = resolve(join(process.cwd(), ZIM_STORAGE_PATH))
    const fullPath = resolve(join(basePath, fileName))

    // Prevent path traversal — resolved path must stay within the storage directory
    if (!fullPath.startsWith(basePath + sep)) {
      throw new Error('Invalid filename')
    }

    const exists = await getFileStatsIfExists(fullPath)
    if (!exists) {
      throw new Error('not_found')
    }

    await deleteFileIfExists(fullPath)

    // Clean up InstalledResource entry
    const parsed = CollectionManifestService.parseZimFilename(fileName)
    if (parsed) {
      await InstalledResource.query()
        .where('resource_id', parsed.resource_id)
        .where('resource_type', 'zim')
        .delete()
      logger.info(`[ZimService] Deleted InstalledResource entry for: ${parsed.resource_id}`)
    }
  }

  // Wikipedia selector methods

  async getWikipediaOptions(): Promise<WikipediaOption[]> {
    try {
      const response = await axios.get(WIKIPEDIA_OPTIONS_URL)
      const data = response.data

      const validated = await vine.validate({
        schema: wikipediaOptionsFileSchema,
        data,
      })

      return validated.options
    } catch (error) {
      logger.error(`[ZimService] Failed to fetch Wikipedia options:`, error)
      throw new Error('Failed to fetch Wikipedia options')
    }
  }

  async getWikipediaSelection(): Promise<WikipediaSelection | null> {
    // Get the single row from wikipedia_selections (there should only ever be one)
    return WikipediaSelection.query().first()
  }

  async getWikipediaState(): Promise<WikipediaState> {
    const options = await this.getWikipediaOptions()
    const selection = await this.getWikipediaSelection()

    return {
      options,
      currentSelection: selection
        ? {
          optionId: selection.option_id,
          status: selection.status,
          filename: selection.filename,
          url: selection.url,
        }
        : null,
    }
  }

  async selectWikipedia(optionId: string): Promise<{ success: boolean; jobId?: string; message?: string }> {
    const options = await this.getWikipediaOptions()
    const selectedOption = options.find((opt) => opt.id === optionId)

    if (!selectedOption) {
      throw new Error(`Invalid Wikipedia option: ${optionId}`)
    }

    const currentSelection = await this.getWikipediaSelection()

    // If same as currently installed, no action needed
    if (currentSelection?.option_id === optionId && currentSelection.status === 'installed') {
      return { success: true, message: t('zim.wikipediaAlreadyInstalled') }
    }

    // Handle "none" option - delete current Wikipedia file and update DB
    if (optionId === 'none') {
      if (currentSelection?.filename) {
        try {
          await this.delete(currentSelection.filename)
          logger.info(`[ZimService] Deleted Wikipedia file: ${currentSelection.filename}`)
        } catch (error) {
          // File might already be deleted, that's OK
          logger.warn(`[ZimService] Could not delete Wikipedia file (may already be gone): ${currentSelection.filename}`)
        }
      }

      // Update or create the selection record (always use first record)
      if (currentSelection) {
        currentSelection.option_id = 'none'
        currentSelection.url = null
        currentSelection.filename = null
        currentSelection.status = 'none'
        await currentSelection.save()
      } else {
        await WikipediaSelection.create({
          option_id: 'none',
          url: null,
          filename: null,
          status: 'none',
        })
      }

      // Restart Kiwix to reflect the change
      await this.dockerService
        .affectContainer(SERVICE_NAMES.KIWIX, 'restart')
        .catch((error) => {
          logger.error(`[ZimService] Failed to restart Kiwix after Wikipedia removal:`, error)
        })

      return { success: true, message: t('zim.wikipediaRemoved') }
    }

    // Start download for the new Wikipedia option
    if (!selectedOption.url) {
      throw new Error('Selected Wikipedia option has no download URL')
    }

    // Check if already downloading
    const existingJob = await RunDownloadJob.getByUrl(selectedOption.url)
    if (existingJob) {
      return { success: false, message: t('zim.wikipediaDownloadInProgress') }
    }

    // Extract filename from URL
    const filename = selectedOption.url.split('/').pop()
    if (!filename) {
      throw new Error('Could not determine filename from URL')
    }

    const filepath = join(process.cwd(), ZIM_STORAGE_PATH, filename)

    // Update or create selection record to show downloading status
    let selection: WikipediaSelection
    if (currentSelection) {
      currentSelection.option_id = optionId
      currentSelection.url = selectedOption.url
      currentSelection.filename = filename
      currentSelection.status = 'downloading'
      await currentSelection.save()
      selection = currentSelection
    } else {
      selection = await WikipediaSelection.create({
        option_id: optionId,
        url: selectedOption.url,
        filename: filename,
        status: 'downloading',
      })
    }

    // Dispatch download job
    const result = await RunDownloadJob.dispatch({
      url: selectedOption.url,
      filepath,
      timeout: 30000,
      allowedMimeTypes: ZIM_MIME_TYPES,
      forceNew: true,
      filetype: 'zim',
    })

    if (!result || !result.job) {
      // Revert status on failure to dispatch
      selection.option_id = currentSelection?.option_id || 'none'
      selection.url = currentSelection?.url || null
      selection.filename = currentSelection?.filename || null
      selection.status = currentSelection?.status || 'none'
      await selection.save()
      throw new Error('Failed to dispatch download job')
    }

    logger.info(`[ZimService] Started Wikipedia download for ${optionId}: ${filename}`)

    return {
      success: true,
      jobId: result.job.id,
      message: t('zim.wikipediaDownloadStarted'),
    }
  }

  async onWikipediaDownloadComplete(url: string, success: boolean): Promise<void> {
    const selection = await this.getWikipediaSelection()

    if (!selection || selection.url !== url) {
      logger.warn(`[ZimService] Wikipedia download complete callback for unknown URL: ${url}`)
      return
    }

    if (success) {
      // Update status to installed
      selection.status = 'installed'
      await selection.save()

      logger.info(`[ZimService] Wikipedia download completed successfully: ${selection.filename}`)

      // Delete the old Wikipedia file if it exists and is different
      // We need to find what was previously installed
      const existingFiles = await this.list()
      const wikipediaFiles = existingFiles.files.filter((f) =>
        f.name.startsWith('wikipedia_en_') && f.name !== selection.filename
      )

      for (const oldFile of wikipediaFiles) {
        try {
          await this.delete(oldFile.name)
          logger.info(`[ZimService] Deleted old Wikipedia file: ${oldFile.name}`)
        } catch (error) {
          logger.warn(`[ZimService] Could not delete old Wikipedia file: ${oldFile.name}`, error)
        }
      }
    } else {
      // Download failed - keep the selection record but mark as failed
      selection.status = 'failed'
      await selection.save()
      logger.error(`[ZimService] Wikipedia download failed for: ${selection.filename}`)
    }
  }
}
