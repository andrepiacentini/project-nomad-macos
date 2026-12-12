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
    // Kiwix catalog category, e.g. "wikipedia", "ted", "stack_exchange"
    category: vine
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    // Only entries whose sole language is `lang`
    exclusive: vine.boolean().optional(),
  })
)

export const listRemoteZimCategoriesValidator = vine.compile(
  vine.object({
    lang: vine
      .string()
      .regex(/^(all|[a-z]{3}(,[a-z]{3})*)$/)
      .optional(),
    exclusive: vine.boolean().optional(),
  })
)
