import { describe, expect, it } from 'vitest'
import { GENERIC_ICON, iconForFile } from '../../src/renderer/src/components/files/fileIcons'

describe('iconForFile', () => {
  it('knows a file by its whole name before its extension', () => {
    expect(iconForFile('package.json').label).toBe('N')
    expect(iconForFile('pnpm-workspace.yaml').label).toBe('P')
    expect(iconForFile('.gitignore').label).toBe('G')
    expect(iconForFile('Dockerfile').label).toBe('D')
  })

  it('picks by extension', () => {
    expect(iconForFile('main.ts').label).toBe('TS')
    expect(iconForFile('vitest.setup.mts').label).toBe('TS')
    expect(iconForFile('App.vue').label).toBe('V')
    expect(iconForFile('README.md').label).toBe('M↓')
    expect(iconForFile('a.b.json').label).toBe('{}')
  })

  it('marks config files and tests ahead of their extension', () => {
    expect(iconForFile('electron.vite.config.ts').label).toBe('⚙')
    expect(iconForFile('eslint.config.mjs').label).toBe('⚙')
    expect(iconForFile('tsconfig.web.json').label).toBe('⚙')
    expect(iconForFile('files.test.ts').label).toBe('T')
  })

  it('marks the files of the environment, with or without a suffix (IDE-149)', () => {
    for (const name of ['.env', '.env.local', '.env.production', '.ENV', 'prod.env']) {
      expect(iconForFile(name).label, name).toBe('EN')
    }
    expect(iconForFile('.environment')).toBe(GENERIC_ICON)
  })

  it('gives an unknown file a plain page', () => {
    expect(iconForFile('notes')).toBe(GENERIC_ICON)
    expect(iconForFile('data.unknownext')).toBe(GENERIC_ICON)
    expect(iconForFile('.hidden')).toBe(GENERIC_ICON)
  })
})
