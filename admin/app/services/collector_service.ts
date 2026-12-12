import { Job } from 'bullmq'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { QueueService } from './queue_service.js'
import { CollectContentJob, COLLECTOR_WORK_PATH } from '#jobs/collect_content_job'
import type { CollectorJob, CollectorParams, CollectorResult } from '../../types/collector.js'

export class CollectorService {
  private queue() {
    return new QueueService().getQueue(CollectContentJob.queue)
  }

  async start(params: CollectorParams): Promise<CollectorJob> {
    const job = await CollectContentJob.dispatch(params)
    return this.toCollectorJob(job, 'waiting')
  }

  async list(): Promise<CollectorJob[]> {
    const states = ['active', 'waiting', 'delayed', 'completed', 'failed'] as const
    const jobs: CollectorJob[] = []
    for (const state of states) {
      for (const job of await this.queue().getJobs([state])) {
        jobs.push(this.toCollectorJob(job, state))
      }
    }
    return jobs.sort((a, b) => b.created_at.localeCompare(a.created_at))
  }

  /** Stops a running collection (the script polls the cancel file) or drops a waiting one */
  async cancel(id: string): Promise<void> {
    const job = await this.queue().getJob(id)
    if (!job) throw new Error('not_found')
    const state = await job.getState()
    if (state === 'waiting' || state === 'delayed') {
      await job.remove()
      return
    }
    if (state !== 'active') throw new Error('not_running')
    await mkdir(join(process.cwd(), COLLECTOR_WORK_PATH), { recursive: true })
    await writeFile(CollectContentJob.cancelFile(id), '')
  }

  /** Removes a finished collection from the list. The ZIM it created stays (Content Manager deletes it). */
  async remove(id: string): Promise<void> {
    const job = await this.queue().getJob(id)
    if (!job) throw new Error('not_found')
    if ((await job.getState()) === 'active') throw new Error('still_running')
    await job.remove()
  }

  private toCollectorJob(job: Job, state: string): CollectorJob {
    const failedReason = job.failedReason || null
    const cancelled = failedReason === 'cancelled'
    const progress = job.progress && typeof job.progress === 'object' ? (job.progress as any) : null
    return {
      id: String(job.id),
      params: job.data as CollectorParams,
      state: cancelled
        ? 'cancelled'
        : state === 'delayed'
          ? 'waiting'
          : (state as CollectorJob['state']),
      progress,
      result: (job.returnvalue as CollectorResult) || null,
      error: cancelled ? null : failedReason,
      created_at: new Date(job.timestamp).toISOString(),
      finished_at: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    }
  }
}
