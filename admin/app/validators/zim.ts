import vine from '@vinejs/vine'

export const listRemoteZimValidator = vine.compile(
  vine.object({
    start: vine.number().min(0).optional(),
    count: vine.number().min(1).max(100).optional(),
    query: vine.string().optional(),
    // ISO 639-3 code(s) from the Kiwix catalog ("por", "por,eng"), or "all" for every language
    lang: vine
      .string()
      .regex(/^(all|[a-z]{3}(,[a-z]{3})*)$/)
      .optional(),
  })
)
