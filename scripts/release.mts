// `pnpm release`, after `pnpm build`: the installer of the system this runs on. A Mac gets a disk
// image (make-installer.mts), Linux an AppImage (make-appimage.mts).
import { buildPlatform } from './app-bundle.mts'

if (buildPlatform === 'darwin') await import('./make-installer.mts')
else if (buildPlatform === 'linux') await import('./make-appimage.mts')
else throw new Error(`There is no installer for ${buildPlatform} yet.`)
