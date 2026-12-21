/** German texts of the area "language". Keys start with "language.". */
export const language = {
  // The notice under the editor while a Swift server is limited, or after it failed for a cause
  // the user can fix (src/main/language/xcode.ts)
  'language.xcode.noBuild': 'Kein Build gefunden: einmal in Xcode oder mit xcodebuild bauen',
  'language.xcode.missingTool':
    'xcode-build-server fehlt: in einem Terminal "brew install xcode-build-server" ausführen, dann das Projekt neu öffnen',
  'language.xcode.schemesUnreadable': 'xcodebuild kann die Schemes des Xcode-Projekts nicht lesen',
  'language.xcode.noScheme': 'Das Xcode-Projekt hat kein Scheme: in Xcode eines anlegen und teilen',
  'language.xcode.configFailed': 'buildServer.json konnte nicht erzeugt werden: Gründe stehen im Log',
  'language.xcode.foreignBuildServer':
    'Die buildServer.json des Projekts stammt nicht von Endurance und startet ein fremdes Programm: sie wird nicht benutzt',

  // The main process refuses to start a server for a folder that is not trusted (IDE-130)
  'language.restricted': 'Eingeschränkter Ordner: Sprachserver starten erst, wenn du ihm vertraust',

  // The errors of a rename that the language proxy refuses (src/main/language/merge.ts)
  'language.rename.nodeModules': 'Umbenennen abgebrochen: Es würde Dateien in node_modules ändern.',
  'language.rename.fileOperations':
    'Umbenennen abgebrochen: Es würde Dateien anlegen, verschieben oder löschen.',
} as const
