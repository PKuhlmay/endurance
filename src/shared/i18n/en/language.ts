import type { Translated } from '../translation'
import type { language as german } from '../de/language'

/** English texts of the area "language". The same keys as the German file. */
export const language: Translated<typeof german> = {
  // The notice under the editor while a Swift server is limited, or after it failed for a cause
  // the user can fix (src/main/language/xcode.ts)
  'language.xcode.noBuild': 'No build found: build once in Xcode or with xcodebuild',
  'language.xcode.missingTool':
    'xcode-build-server is missing: run "brew install xcode-build-server" in a terminal, then reopen the project',
  'language.xcode.schemesUnreadable': 'xcodebuild can’t read the schemes of the Xcode project',
  'language.xcode.noScheme': 'The Xcode project has no scheme: create one in Xcode and share it',
  'language.xcode.configFailed': 'buildServer.json couldn’t be created: the reasons are in the log',
  'language.xcode.foreignBuildServer':
    'The project’s buildServer.json was not written by Endurance and starts a foreign program: it is not used',

  // The main process refuses to start a server for a folder that is not trusted (IDE-130)
  'language.restricted': 'Restricted folder: language servers only start once you trust it',

  // The errors of a rename that the language proxy refuses (src/main/language/merge.ts)
  'language.rename.nodeModules': 'Rename cancelled: it would change files in node_modules.',
  'language.rename.fileOperations': 'Rename cancelled: it would create, move or delete files.',
}
