import { FileEntry } from './files.js'

export type ZimFileWithMetadata = FileEntry & {
  title: string | null
  summary: string | null
  author: string | null
  size_bytes: number | null
}

/** A ".zim.part" file: a ZIM download in progress, or one that stopped and was never finished */
export type PartialZimFile = {
  name: string
  size_bytes: number
  modified_at: string
  /** A download job for this file is waiting or running */
  downloading: boolean
  /** Job progress in percent, when downloading */
  progress: number | null
}

export type ListPartialZimFilesResponse = {
  files: PartialZimFile[]
}

export type ListZimFilesResponse = {
  files: ZimFileWithMetadata[]
  next?: string
}

export type ListRemoteZimFilesResponse = {
  items: RemoteZimFileEntry[]
  has_more: boolean
  total_count: number
}

export type RawRemoteZimFileEntry = {
  'id': string
  'title': string
  'updated': string
  'summary': string
  'language': string
  'name': string
  'flavour': string
  'category': string
  'tags': string
  'articleCount': number
  'mediaCount': number
  'link': Record<string, string>[]
  'author': {
    name: string
  }
  'publisher': {
    name: string
  }
  'dc:issued': string
}

export type RawListRemoteZimFilesResponse = {
  '?xml': string
  'feed': {
    id: string
    link: string[]
    title: string
    updated: string
    totalResults: number
    startIndex: number
    itemsPerPage: number
    entry?: RawRemoteZimFileEntry | RawRemoteZimFileEntry[]
  }
}

/** A language offered by the Kiwix catalog. `code` is ISO 639-3 (e.g. "por", "eng"). */
export type RemoteZimLanguage = {
  code: string
  name: string
  count: number
}

/** A Kiwix catalog category (e.g. "wikipedia", "ted") and how many entries it has. */
export type RemoteZimCategory = {
  name: string
  count: number
}

export type RemoteZimFileEntry = {
  id: string
  title: string
  updated: string
  summary: string
  size_bytes: number
  download_url: string
  author: string
  file_name: string
  /** ISO 639-3 codes; more than one means a multilingual collection */
  languages: string[]
  category: string
  /** Variant of the same content: "mini" (intro only), "nopic" (no images), "maxi" (full), or "" */
  flavour: string
}

export type ExtractZIMContentOptions = {
  strategy?: ExtractZIMChunkingStrategy
  maxArticles?: number
  onProgress?: (processedArticles: number, totalArticles: number) => void
  // Batch processing options to avoid lock timeouts
  startOffset?: number  // Article index to start from for resuming
  batchSize?: number    // Max articles to process in this batch
}

export type ExtractZIMChunkingStrategy = 'structured' | 'simple'

export type ZIMArchiveMetadata = {
  title: string
  creator: string
  publisher: string
  date: string
  language: string
  description: string
}

export type ZIMContentChunk = {
  // Content
  text: string

  // Article-level context
  articleTitle: string
  articlePath: string

  // Section-level context for structured chunks
  sectionTitle: string
  fullTitle: string // Combined "Article Title - Section Title"
  hierarchy: string // Breadcrumb trail
  sectionLevel?: number // Heading level (2=h2, 3=h3, etc.)

  // Document grouping
  documentId: string // Same for all chunks from one article

  // Archive metadata
  archiveMetadata: ZIMArchiveMetadata

  // Extraction metadata
  strategy: ExtractZIMChunkingStrategy
}