// `pnpm release`, after `pnpm build`: the installer of the system this runs on. A Mac gets a disk
// image (make-installer.mts), Linux an AppImage (make-appimage.mts), Windows a setup program
// (make-setup.mts).
import { buildPlatform } from './app-bundle.mts'

if (buildPlatform === 'darwin') await import('./make-installer.mts')
else if (buildPlatform === 'linux') await import('./make-appimage.mts')
else if (buildPlatform === 'win32') await import('./make-setup.mts')
else throw new Error(`There is no installer for ${buildPlatform} yet.`)
