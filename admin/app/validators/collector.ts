import vine from '@vinejs/vine'

export const startCollectorValidator = vine.compile(
  vine.object({
    start_url: vine.string().trim().url({ require_tld: false, protocols: ['http', 'https'] }),
    scope: vine.string().trim().url({ require_tld: false, protocols: ['http', 'https'] }).optional(),
    title: vine.string().trim().minLength(1).maxLength(80),
    language: vine.string().trim().regex(/^[a-z]{3}$/).optional(),
    max_depth: vine.number().min(0).max(5).optional(),
    max_pages: vine.number().min(1).max(2000).optional(),
    delay: vine.number().min(0.5).max(10).optional(),
    download_files: vine.boolean().optional(),
    download_images: vine.boolean().optional(),
    max_file_mb: vine.number().min(1).max(4000).optional(),
    max_files: vine.number().min(0).max(5000).optional(),
  })
)

export const collectorIdValidator = vine.compile(
  vine.object({
    params: vine.object({
      id: vine.string().trim().regex(/^[0-9A-Za-z_-]{1,64}$/),
    }),
  })
)
