import { HttpContext } from '@adonisjs/core/http'
import en from '../locales/en.js'
import ptBR from '../locales/pt_br.js'

/**
 * Server-side translations for messages the UI shows (API responses, notifications).
 *
 * The language comes from the current request's Accept-Language header, which the frontend sets to the
 * interface language (inertia/lib/api.ts). Outside a request (queue jobs, broadcasts) it falls back to
 * English: broadcasts send a `message_key` instead, which the browser translates.
 *
 * Keys are dotted paths into app/locales/en.ts, e.g. t('ollama.modelAlreadyInstalled').
 * Placeholders use {{name}}: t('system.updateInProgress', { stage }).
 */

export type ServerLanguage = 'en' | 'pt-BR'

type Messages = { [key: string]: string | Messages }

const catalogs: Record<ServerLanguage, Messages> = { en, 'pt-BR': ptBR }

export function languageFromHeader(header: string | undefined | null): ServerLanguage {
  // Only the first (preferred) language matters: "pt-BR,pt;q=0.9,en;q=0.8"
  const first = (header || '').split(',')[0].trim().toLowerCase()
  return first.startsWith('pt') ? 'pt-BR' : 'en'
}

export function requestLanguage(): ServerLanguage {
  const ctx = HttpContext.get()
  return languageFromHeader(ctx?.request.header('accept-language'))
}

function lookup(catalog: Messages, key: string): string | undefined {
  let node: string | Messages | undefined = catalog
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

function interpolate(template: string, params?: Record<string, unknown>): string {
  if (!params) return template
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) =>
    name in params ? String(params[name]) : match
  )
}

/** Translate `key` into the request's language (English fallback, then the key itself). */
export function t(key: string, params?: Record<string, unknown>, language?: ServerLanguage): string {
  const lang = language ?? requestLanguage()
  const template = lookup(catalogs[lang], key) ?? lookup(catalogs.en, key) ?? key
  return interpolate(template, params)
}

/** English text for logs and for broadcasts' fallback `message` */
export function tEn(key: string, params?: Record<string, unknown>): string {
  return t(key, params, 'en')
}
