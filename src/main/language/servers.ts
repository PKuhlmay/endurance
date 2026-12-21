import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { LanguageServerId } from '../../shared/language'
import { pyrightSettings } from './python'
import { somesassSettings } from './scss'
import { swiftLaunchSpec } from './swift'

/** Where the servers and what they need are on disk. */
export interface ServerPaths {
  /** The script that starts vtsls. */
  vtslsBin: string
  /** The script that starts some-sass-language-server. */
  somesassBin: string
  /** The script that starts the pyright language server. */
  pyrightBin: string
  /** The script that starts the Vue language server. */
  vueServerBin: string
  /** A folder that has `node_modules/@vue/typescript-plugin` at or above it. */
  pluginLocation: string
  /** The `lib` folder of the TypeScript that both vtsls and the plugin run on. */
  tsdk: string
}

/**
 * The folder whose `node_modules` hold the servers. They are no part of `app.asar`: tsserver
 * turns the archive off for itself and reads its libraries as files, and the other servers read
 * their own folders the same way. A packaged app has them in `Resources/language-servers`, next
 * to the archive (`scripts/package-app.mts`).
 */
export const serverRoot = (appPath: string, packaged: boolean): string =>
  packaged ? join(dirname(appPath), 'language-servers') : appPath

export function resolveServerPaths(root: string): ServerPaths {
  const require = createRequire(join(root, 'package.json'))
  const packageDir = (name: string): string => dirname(require.resolve(`${name}/package.json`))
  return {
    vtslsBin: join(packageDir('@vtsls/language-server'), 'bin', 'vtsls.js'),
    // Its `exports` leave out `package.json`, so `packageDir` cannot find it.
    somesassBin: join(root, 'node_modules', 'some-sass-language-server', 'bin', 'some-sass-language-server'),
    // The bin of `pyright-langserver`: it sets the folder of the bundle, then loads `dist/`.
    pyrightBin: join(packageDir('pyright'), 'langserver.index.js'),
    vueServerBin: join(packageDir('@vue/language-server'), 'bin', 'vue-language-server.js'),
    pluginLocation: root,
    tsdk: join(packageDir('typescript'), 'lib'),
  }
}

type Json = Record<string, unknown>

/** What vtsls asks for with `workspace/configuration`. */
export function vtslsSettings(paths: ServerPaths): Json {
  // Renaming at a usage of an import must rename the declaration, not add `x as y` locally.
  const preferences = { useAliasesForRenames: false }
  return {
    vtsls: {
      // vtsls ships its own TypeScript (5.9) and uses it silently without this.
      typescript: { globalTsdk: paths.tsdk },
      tsserver: {
        globalPlugins: [
          {
            name: '@vue/typescript-plugin',
            location: paths.pluginLocation,
            languages: ['vue'],
            configNamespace: 'typescript',
            enableForWorkspaceTypeScriptVersions: true,
          },
        ],
      },
    },
    typescript: {
      disableAutomaticTypeAcquisition: true,
      // While a project loads, vtsls would ask a separate syntax server, which answers with
      // what one file shows: definitions stop at the import, renames miss other files, and no
      // error says so. With this, early requests wait instead.
      tsserver: { useSyntaxServer: 'never' },
      preferences,
    },
    // Not a duplicate: for `.vue` documents (language id `vue`) vtsls reads `javascript`.
    javascript: { preferences },
  }
}

/** The part of the settings that a section name like `vtsls.typescript` points to. */
export function settingFor(settings: Json, section: string | undefined): unknown {
  if (!section) return settings
  let value: unknown = settings
  for (const key of section.split('.')) {
    if (typeof value !== 'object' || value === null) return null
    value = (value as Json)[key]
  }
  return value ?? null
}

export interface LaunchSpec {
  /** What the process is, for the log. */
  label: string
  /** The script Node runs, or with `native` the program itself, and its arguments. */
  script: string
  args: string[]
  /** `script` is a program of its own (sourcekit-lsp), not a script for Node. */
  native?: boolean
  cwd: string
  /** Answers `workspace/configuration`. */
  settings: Json
  /**
   * The server takes the folder of the project from `workspaceFolders` of `initialize`, and
   * ignores `rootUri` (pyright then has no project: no import of a project file resolves). The
   * UI's client only sends `rootUri`, so the connection adds the folder.
   */
  workspaceFolders?: boolean
  /**
   * A second process that runs beside this one as the same server for the UI. The Vue server
   * of `.vue` files: it starts with the first of them and ends with this process (`hub.ts`).
   */
  companion?: LaunchSpec
}

/** The Vue server. It takes everything it asks `workspace/configuration` for as `null`. */
export function vueLaunchSpec(paths: ServerPaths, projectRoot: string): LaunchSpec {
  return {
    label: 'vue',
    script: paths.vueServerBin,
    // It finds TypeScript by this, and asks vtsls for everything else (`hub.ts`).
    args: ['--stdio', `--tsdk=${paths.tsdk}`],
    cwd: projectRoot,
    settings: {},
  }
}

/** Asynchronous because the Python server looks at the project's files for its interpreter (IDE-131). */
export async function launchSpec(
  server: LanguageServerId,
  paths: ServerPaths,
  projectRoot: string,
  /** The path of a native server's program, looked up when the server starts. */
  program?: string,
): Promise<LaunchSpec> {
  switch (server) {
    case 'swift':
      return swiftLaunchSpec(projectRoot, program)
    case 'typescript':
      return {
        label: 'typescript',
        script: paths.vtslsBin,
        args: ['--stdio'],
        cwd: projectRoot,
        settings: vtslsSettings(paths),
        companion: vueLaunchSpec(paths, projectRoot),
      }
    case 'scss':
      return {
        label: 'scss',
        script: paths.somesassBin,
        args: ['--stdio'],
        cwd: projectRoot,
        settings: somesassSettings(projectRoot),
      }
    case 'python':
      return {
        label: 'python',
        script: paths.pyrightBin,
        args: ['--stdio'],
        cwd: projectRoot,
        // Looked up when the process starts, so a restart finds an environment made since.
        settings: await pyrightSettings(projectRoot),
        workspaceFolders: true,
      }
  }
}
