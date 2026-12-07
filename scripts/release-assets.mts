// How the files of a release are named, the same way for every system:
// `Endurance_<version>_<System>-<arch>[-<kind>].<extension>`, for example
// `Endurance_1.5.0_macOS-arm64.dmg` or `Endurance_1.5.0_Linux-x64.AppImage`.
import { bundleName } from './app-bundle.mts'

/** The system as people call it, by Node's `process.platform`. */
const systemNames: Readonly<Record<string, string>> = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
}

export interface ReleaseAsset {
  version: string
  /** Node's `process.platform`. */
  platform: string
  /** Node's `process.arch`: `arm64` or `x64`. */
  arch: string
  /** Without the dot: `dmg`, `AppImage`, `exe`. */
  extension: string
  /** Tells apart several files of one system, for example `setup` and `portable`. */
  kind?: string
}

export function releaseAssetName({ version, platform, arch, extension, kind }: ReleaseAsset): string {
  const system = systemNames[platform]
  if (system === undefined) throw new Error(`No release name for the platform "${platform}".`)
  const target = [system, arch, ...(kind === undefined ? [] : [kind])].join('-')
  return `${bundleName}_${version}_${target}.${extension}`
}
