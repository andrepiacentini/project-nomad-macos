import i18n from './i18n'

/**
 * App names and descriptions are stored in English in the database (database/seeders/service_seeder.ts).
 * These helpers show them in the interface language, but only while they still hold the default
 * English text: anything else (a name the user customized, a future app) is shown as stored.
 */

// Default English text -> key under `apps:` (inertia/locales/<lang>/apps.json)
const DEFAULT_NAMES: Record<string, string> = {
  'Information Library': 'names.informationLibrary',
  'Qdrant Vector Database': 'names.qdrant',
  'AI Assistant': 'names.aiAssistant',
  'Data Tools': 'names.dataTools',
  'Notes': 'names.notes',
  'Education Platform': 'names.educationPlatform',
}

const DEFAULT_DESCRIPTIONS: Record<string, string> = {
  'Offline access to Wikipedia, medical references, how-to guides, and encyclopedias':
    'descriptions.kiwix',
  'Vector database for storing and searching embeddings': 'descriptions.qdrant',
  'Local AI chat that runs entirely on your hardware - no internet required': 'descriptions.ollama',
  'Swiss Army knife for data encoding, encryption, and analysis': 'descriptions.cyberchef',
  'Simple note-taking app with local storage': 'descriptions.flatnotes',
  'Interactive learning platform with video courses and exercises': 'descriptions.kolibri',
}

function translateDefault(text: string | null | undefined, table: Record<string, string>): string {
  if (!text) return ''
  const key = table[text.trim()]
  return key ? i18n.t(key, { ns: 'apps', defaultValue: text }) : text
}

/** An app's display name (e.g. friendly_name, or the shared aiAssistantName prop) */
export function serviceDisplayName(name: string | null | undefined): string {
  return translateDefault(name, DEFAULT_NAMES)
}

/** An app's description */
export function serviceDescription(description: string | null | undefined): string {
  return translateDefault(description, DEFAULT_DESCRIPTIONS)
}
