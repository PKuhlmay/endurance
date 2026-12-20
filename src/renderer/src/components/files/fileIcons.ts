/** What a row of the file tree shows in front of its name. */
export interface FileIcon {
  /** One or two characters inside the badge; empty for a plain page. */
  label: string
  color: string
}

const TS = '#3178c6'
const JS = '#d9a400'
const VUE = '#3fa876'
const JSON_COLOR = '#c47a1e'
const MARKDOWN = '#4a7bd0'
const STYLE = '#8a56d1'
const HTML = '#e0562a'
const CONFIG = '#6b7280'
const TEST = '#2e9d57'
const SHELL = '#4d5560'
const DOCKER = '#2a8bd6'
const RED = '#c9473f'
const IMAGE = '#2a9a9a'

export const FOLDER_COLOR = '#7f93b5'

/** Plain page: a file we have no badge for. */
export const GENERIC_ICON: FileIcon = { label: '', color: '' }

const ENV_ICON: FileIcon = { label: 'EN', color: CONFIG }

/** Files that are known by their whole name. Compared in lower case. */
const BY_NAME = new Map<string, FileIcon>([
  ['package.json', { label: 'N', color: '#cb3837' }],
  ['pnpm-lock.yaml', { label: 'LK', color: CONFIG }],
  ['pnpm-workspace.yaml', { label: 'P', color: '#e8890c' }],
  ['package-lock.json', { label: 'LK', color: CONFIG }],
  ['yarn.lock', { label: 'LK', color: CONFIG }],
  ['.gitignore', { label: 'G', color: '#e44d26' }],
  ['.gitattributes', { label: 'G', color: '#e44d26' }],
  ['.editorconfig', { label: 'EC', color: CONFIG }],
  ['.prettierrc', { label: 'PR', color: CONFIG }],
  ['dockerfile', { label: 'D', color: DOCKER }],
  ['docker-compose.yml', { label: 'D', color: DOCKER }],
  ['docker-compose.yaml', { label: 'D', color: DOCKER }],
  ['license', { label: 'LI', color: CONFIG }],
])

const BY_EXTENSION = new Map<string, FileIcon>([
  ['ts', { label: 'TS', color: TS }],
  ['mts', { label: 'TS', color: TS }],
  ['cts', { label: 'TS', color: TS }],
  ['tsx', { label: 'TS', color: TS }],
  ['js', { label: 'JS', color: JS }],
  ['mjs', { label: 'JS', color: JS }],
  ['cjs', { label: 'JS', color: JS }],
  ['jsx', { label: 'JS', color: JS }],
  ['vue', { label: 'V', color: VUE }],
  ['json', { label: '{}', color: JSON_COLOR }],
  ['jsonc', { label: '{}', color: JSON_COLOR }],
  ['json5', { label: '{}', color: JSON_COLOR }],
  ['md', { label: 'M↓', color: MARKDOWN }],
  ['markdown', { label: 'M↓', color: MARKDOWN }],
  ['css', { label: 'CS', color: STYLE }],
  ['scss', { label: 'SC', color: '#c6538c' }],
  ['sass', { label: 'SA', color: '#c6538c' }],
  ['html', { label: 'H', color: HTML }],
  ['htm', { label: 'H', color: HTML }],
  ['yaml', { label: 'Y', color: RED }],
  ['yml', { label: 'Y', color: RED }],
  ['toml', { label: 'T', color: CONFIG }],
  ['xml', { label: 'X', color: CONFIG }],
  ['svg', { label: 'SV', color: IMAGE }],
  ['png', { label: 'IMG', color: IMAGE }],
  ['jpg', { label: 'IMG', color: IMAGE }],
  ['jpeg', { label: 'IMG', color: IMAGE }],
  ['gif', { label: 'IMG', color: IMAGE }],
  ['webp', { label: 'IMG', color: IMAGE }],
  ['ico', { label: 'IMG', color: IMAGE }],
  ['icns', { label: 'IMG', color: IMAGE }],
  ['py', { label: 'PY', color: '#3d7ab8' }],
  ['swift', { label: 'SW', color: '#ee5a2f' }],
  ['sh', { label: '>_', color: SHELL }],
  ['zsh', { label: '>_', color: SHELL }],
  ['bash', { label: '>_', color: SHELL }],
  ['env', { label: 'EN', color: CONFIG }],
  ['lock', { label: 'LK', color: CONFIG }],
  ['log', { label: 'LG', color: CONFIG }],
  ['txt', { label: 'TX', color: CONFIG }],
  ['sql', { label: 'DB', color: '#b06a2c' }],
  ['dmg', { label: 'DM', color: CONFIG }],
  ['pdf', { label: 'PDF', color: RED }],
])

/** Names like `vite.config.ts`, `eslint.config.mjs`, `tsconfig.web.json`, `.eslintrc.json`. */
const CONFIG_NAME = /^(?:tsconfig(?:\..+)?\.json|\.?[\w.-]+\.config\.[cm]?[jt]s|\.[\w-]+rc(?:\.[\w]+)?)$/
const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/

/** The icon of a file by its name; a name we do not know gets a plain page. */
export function iconForFile(name: string): FileIcon {
  const lower = name.toLowerCase()
  const known = BY_NAME.get(lower)
  if (known) return known
  // `.env` has no extension, and `.env.local` would be taken for a file of the type "local".
  if (lower === '.env' || lower.startsWith('.env.')) return ENV_ICON
  if (TEST_NAME.test(lower)) return { label: 'T', color: TEST }
  if (CONFIG_NAME.test(lower)) return { label: '⚙', color: CONFIG }
  const dot = lower.lastIndexOf('.')
  // ".gitignore" has no extension; "a.ts" has one.
  const extension = dot > 0 ? lower.slice(dot + 1) : ''
  return BY_EXTENSION.get(extension) ?? GENERIC_ICON
}
