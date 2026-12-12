import { Job } from 'bullmq'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdir, rm, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import logger from '@adonisjs/core/services/logger'
import { QueueService } from '#services/queue_service'
import { DockerService } from '#services/docker_service'
import { SERVICE_NAMES } from '../../constants/service_names.js'
import { ZIM_STORAGE_PATH } from '../utils/fs.js'
import type { CollectorParams, CollectorProgress, CollectorResult } from '../../types/collector.js'

/** Python with libzim + beautifulsoup4, installed in the admin image (see Dockerfile) */
const PYTHON = process.env.NOMAD_COLLECTOR_PYTHON || '/opt/collector/bin/python'
const SCRIPT = join(process.cwd(), 'collector', 'collect.py')
export const COLLECTOR_WORK_PATH = '/storage/collector'

/**
 * Crawls a website and packs it into a ZIM for Kiwix, by running admin/collector/collect.py.
 * The script reports JSON lines on stdout; progress is stored on the job (job.progress).
 * Cancel: CollectorService creates <work>/<job id>.cancel, which the script polls.
 */
export class CollectContentJob {
  static get queue() {
    return 'collector'
  }

  static get key() {
    return 'collect-content'
  }

  static workDir(jobId: string) {
    return join(process.cwd(), COLLECTOR_WORK_PATH, jobId)
  }

  static cancelFile(jobId: string) {
    return join(process.cwd(), COLLECTOR_WORK_PATH, `${jobId}.cancel`)
  }

  static zimFileName(params: CollectorParams) {
    const slug =
      params.title
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60) || 'colecao'
    const month = new Date().toISOString().slice(0, 7)
    return `nomad-collector_${slug}_${month}.zim`
  }

  async handle(job: Job): Promise<CollectorResult> {
    const params = job.data as CollectorParams
    const jobId = String(job.id)
    const workDir = CollectContentJob.workDir(jobId)
    const cancelFile = CollectContentJob.cancelFile(jobId)
    const zimName = CollectContentJob.zimFileName(params)
    const output = join(process.cwd(), ZIM_STORAGE_PATH, zimName)

    // Cancelled while still waiting in the queue
    if (await exists(cancelFile)) {
      await rm(cancelFile, { force: true })
      throw new Error('cancelled')
    }

    await mkdir(workDir, { recursive: true })
    const configPath = join(workDir, 'config.json')
    await writeFile(
      configPath,
      JSON.stringify({ ...params, output, work_dir: workDir, cancel_file: cancelFile }),
      'utf-8'
    )

    let result: CollectorResult | null = null
    let errorMessage: string | null = null
    let lastProgressAt = 0

    try {
      const child = spawn(PYTHON, [SCRIPT, configPath], { stdio: ['ignore', 'pipe', 'pipe'] })
      const stderr: string[] = []
      child.stderr.on('data', (chunk) => {
        stderr.push(String(chunk))
        if (stderr.length > 50) stderr.shift()
      })

      const lines = createInterface({ input: child.stdout })
      for await (const line of lines) {
        if (!line.startsWith('{')) continue // libzim prints its own progress lines
        let event: any
        try {
          event = JSON.parse(line)
        } catch {
          continue
        }
        if (event.type === 'progress') {
          // At most one Redis write per second
          if (Date.now() - lastProgressAt > 1000) {
            lastProgressAt = Date.now()
            const { type, ...progress } = event
            await job.updateProgress(progress as CollectorProgress)
          }
        } else if (event.type === 'log') {
          logger.info(`[CollectContentJob] ${job.id}: ${event.message}`)
        } else if (event.type === 'done') {
          result = {
            zim: event.zim,
            zim_name: zimName,
            size: event.size,
            pages: event.pages,
            files: event.files,
            images: event.images,
            failed: event.failed ?? [],
          }
        } else if (event.type === 'error') {
          errorMessage = event.cancelled ? 'cancelled' : event.message
        }
      }

      const code: number = await new Promise((resolve) => {
        if (child.exitCode !== null) resolve(child.exitCode)
        else child.on('close', (c) => resolve(c ?? 1))
      })
      if (!result) {
        throw new Error(
          errorMessage ||
            `collector exited with code ${code}: ${stderr.join('').trim().split('\n').slice(-3).join(' ')}`
        )
      }
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {})
      await rm(cancelFile, { force: true }).catch(() => {})
    }

    // Kiwix only reads ZIM files at startup
    await new DockerService().affectContainer(SERVICE_NAMES.KIWIX, 'restart').catch((error) => {
      logger.warn(`[CollectContentJob] Could not restart Kiwix: ${error.message}`)
    })
    logger.info(`[CollectContentJob] ${job.id}: created ${zimName} (${result.pages} pages, ${result.files} files)`)
    return result
  }

  static async dispatch(params: CollectorParams) {
    const queue = new QueueService().getQueue(this.queue)
    return queue.add(this.key, params, {
      attempts: 1, // a crawl that failed is better retried by the user than repeated blindly
      removeOnComplete: false,
      removeOnFail: false,
    })
  }
}

async function exists(path: string) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
