import type { AppApi } from './app'
import type { ClaudeApi } from './claude'
import type { EditorApi } from './editor'
import type { FilesApi } from './files'
import type { GitApi } from './git'
import type { JiraApi } from './jira'
import type { LanguageApi } from './language'
import type { MenuApi } from './menu'
import type { ProcessesApi } from './processes'
import type { ProjectsApi } from './projects'
import type { SearchApi } from './search'
import type { StartApi } from './start'
import type { StateApi } from './state'
import type { TerminalApi } from './terminal'
import type { UpdateApi } from './update'
import type { UsageApi } from './usage'

/** Everything the UI can reach outside its own page, as `window.endurance`. One line per domain. */
export interface EnduranceApi {
  app: AppApi
  claude: ClaudeApi
  editor: EditorApi
  files: FilesApi
  git: GitApi
  jira: JiraApi
  language: LanguageApi
  menu: MenuApi
  processes: ProcessesApi
  projects: ProjectsApi
  search: SearchApi
  start: StartApi
  state: StateApi
  terminal: TerminalApi
  update: UpdateApi
  usage: UsageApi
}
