/** Settings of one content collection (see admin/collector/collect.py) */
export type CollectorParams = {
  start_url: string
  /** Pages are followed only under this URL prefix */
  scope: string
  title: string
  /** ISO 639-3 */
  language: string
  max_depth: number
  max_pages: number
  /** Seconds between requests to the site */
  delay: number
  download_files: boolean
  download_images: boolean
  max_file_mb: number
  /** 0 = no limit */
  max_files: number
}

export type CollectorStage = 'queued' | 'crawling' | 'files' | 'pages' | 'zim'

export type CollectorProgress = {
  stage: CollectorStage
  pages: number
  files: number
  images: number
  failed: number
  current: string
}

export type CollectorResult = {
  zim: string
  zim_name: string
  size: number
  pages: number
  files: number
  images: number
  failed: { url: string; error: string }[]
}

export type CollectorJobState = 'waiting' | 'active' | 'completed' | 'failed' | 'cancelled'

export type CollectorJob = {
  id: string
  params: CollectorParams
  state: CollectorJobState
  progress: CollectorProgress | null
  result: CollectorResult | null
  error: string | null
  created_at: string
  finished_at: string | null
}
