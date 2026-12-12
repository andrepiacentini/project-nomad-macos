import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { CollectorService } from '#services/collector_service'
import { collectorIdValidator, startCollectorValidator } from '#validators/collector'
import { assertNotPrivateUrl } from '#validators/common'
import { t } from '../utils/i18n.js'

@inject()
export default class CollectorController {
  constructor(private collectorService: CollectorService) {}

  async index({}: HttpContext) {
    return { jobs: await this.collectorService.list() }
  }

  async start({ request, response }: HttpContext) {
    const payload = await request.validateUsing(startCollectorValidator)
    try {
      assertNotPrivateUrl(payload.start_url)
      if (payload.scope) assertNotPrivateUrl(payload.scope)
    } catch {
      return response.status(422).send({ message: t('collector.privateUrl') })
    }

    // Default scope: the start page's folder (https://site/p/library.html -> https://site/p/)
    const scope = payload.scope || payload.start_url.replace(/[?#].*$/, '').replace(/[^/]*$/, '')
    const job = await this.collectorService.start({
      start_url: payload.start_url,
      scope,
      title: payload.title,
      language: payload.language ?? 'por',
      max_depth: payload.max_depth ?? 2,
      max_pages: payload.max_pages ?? 300,
      delay: payload.delay ?? 1,
      download_files: payload.download_files ?? true,
      download_images: payload.download_images ?? true,
      max_file_mb: payload.max_file_mb ?? 200,
      max_files: payload.max_files ?? 0,
    })
    return { message: t('collector.started'), job }
  }

  async cancel({ request, response }: HttpContext) {
    const { params } = await request.validateUsing(collectorIdValidator)
    try {
      await this.collectorService.cancel(params.id)
    } catch (error) {
      if (error.message === 'not_found') return response.status(404).send({ message: t('collector.notFound') })
      if (error.message === 'not_running') return response.status(409).send({ message: t('collector.notRunning') })
      throw error
    }
    return { message: t('collector.cancelling') }
  }

  async destroy({ request, response }: HttpContext) {
    const { params } = await request.validateUsing(collectorIdValidator)
    try {
      await this.collectorService.remove(params.id)
    } catch (error) {
      if (error.message === 'not_found') return response.status(404).send({ message: t('collector.notFound') })
      if (error.message === 'still_running') return response.status(409).send({ message: t('collector.stillRunning') })
      throw error
    }
    return { message: t('collector.removed') }
  }
}
