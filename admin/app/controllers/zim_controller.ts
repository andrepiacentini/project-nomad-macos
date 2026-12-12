import { ZimService } from '#services/zim_service'
import {
  assertNotPrivateUrl,
  downloadCategoryTierValidator,
  filenameParamValidator,
  remoteDownloadWithMetadataValidator,
  selectWikipediaValidator,
} from '#validators/common'
import { listRemoteZimCategoriesValidator, listRemoteZimValidator } from '#validators/zim'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { t } from '../utils/i18n.js'

@inject()
export default class ZimController {
  constructor(private zimService: ZimService) {}

  async list({}: HttpContext) {
    return await this.zimService.list()
  }

  async listRemote({ request }: HttpContext) {
    const payload = await request.validateUsing(listRemoteZimValidator)
    const { start = 0, count = 12, query, lang, category, exclusive } = payload
    return await this.zimService.listRemote({ start, count, query, lang, category, exclusive })
  }

  async listRemoteCategories({ request }: HttpContext) {
    const { lang, exclusive } = await request.validateUsing(listRemoteZimCategoriesValidator)
    return await this.zimService.listRemoteCategories({ lang, exclusive })
  }

  async listRemoteLanguages({}: HttpContext) {
    return await this.zimService.listRemoteLanguages()
  }

  async downloadRemote({ request }: HttpContext) {
    const payload = await request.validateUsing(remoteDownloadWithMetadataValidator)
    assertNotPrivateUrl(payload.url)
    const { filename, jobId } = await this.zimService.downloadRemote(payload.url)

    return {
      message: t('zim.downloadStarted'),
      filename,
      jobId,
      url: payload.url,
    }
  }

  async listCuratedCategories({}: HttpContext) {
    return await this.zimService.listCuratedCategories()
  }

  async downloadCategoryTier({ request }: HttpContext) {
    const payload = await request.validateUsing(downloadCategoryTierValidator)
    const resources = await this.zimService.downloadCategoryTier(
      payload.categorySlug,
      payload.tierSlug
    )

    return {
      message: t('zim.downloadStarted'),
      categorySlug: payload.categorySlug,
      tierSlug: payload.tierSlug,
      resources,
    }
  }

  async listPartial({}: HttpContext) {
    return await this.zimService.listPartial()
  }

  async resumePartial({ request, response }: HttpContext) {
    const payload = await request.validateUsing(filenameParamValidator)

    try {
      await this.zimService.resumePartial(payload.params.filename)
    } catch (error) {
      if (error.message === 'not_found') {
        return response.status(404).send({
          message: t('zim.fileNotFound', { filename: payload.params.filename }),
        })
      }
      if (error.message === 'download_in_progress') {
        return response.status(409).send({ message: t('zim.partialAlreadyDownloading') })
      }
      if (error.message === 'source_unknown') {
        return response.status(422).send({ message: t('zim.partialSourceUnknown') })
      }
      throw error
    }

    return { message: t('zim.partialResumed') }
  }

  async deletePartial({ request, response }: HttpContext) {
    const payload = await request.validateUsing(filenameParamValidator)

    try {
      await this.zimService.deletePartial(payload.params.filename)
    } catch (error) {
      if (error.message === 'not_found') {
        return response.status(404).send({
          message: t('zim.fileNotFound', { filename: payload.params.filename }),
        })
      }
      if (error.message === 'download_in_progress') {
        return response.status(409).send({ message: t('zim.partialDownloadInProgress') })
      }
      throw error
    }

    return { message: t('zim.partialDeleted') }
  }

  async delete({ request, response }: HttpContext) {
    const payload = await request.validateUsing(filenameParamValidator)

    try {
      await this.zimService.delete(payload.params.filename)
    } catch (error) {
      if (error.message === 'not_found') {
        return response.status(404).send({
          message: t('zim.fileNotFound', { filename: payload.params.filename }),
        })
      }
      throw error // Re-throw any other errors and let the global error handler catch
    }

    return {
      message: t('zim.fileDeleted'),
    }
  }

  // Wikipedia selector endpoints

  async getWikipediaState({}: HttpContext) {
    return this.zimService.getWikipediaState()
  }

  async selectWikipedia({ request }: HttpContext) {
    const payload = await request.validateUsing(selectWikipediaValidator)
    return this.zimService.selectWikipedia(payload.optionId)
  }
}
