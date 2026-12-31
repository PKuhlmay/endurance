import { contextBridge } from 'electron'
import type { EnduranceApi } from '../shared/bridge'
import { appBridge } from './app'
import { claudeBridge } from './claude'
import { editorBridge } from './editor'
import { filesBridge } from './files'
import { gitBridge } from './git'
import { jiraBridge } from './jira'
import { languageBridge } from './language'
import { menuBridge } from './menu'
import { processesBridge } from './processes'
import { projectsBridge } from './projects'
import { searchBridge } from './search'
import { startBridge } from './start'
import { stateBridge } from './state'
import { terminalBridge } from './terminal'
import { updateBridge } from './update'
import { usageBridge } from './usage'

// One line per domain.
const api: EnduranceApi = {
  app: appBridge,
  claude: claudeBridge,
  editor: editorBridge,
  files: filesBridge,
  git: gitBridge,
  jira: jiraBridge,
  language: languageBridge,
  menu: menuBridge,
  processes: processesBridge,
  projects: projectsBridge,
  search: searchBridge,
  start: startBridge,
  state: stateBridge,
  terminal: terminalBridge,
  update: updateBridge,
  usage: usageBridge,
}

contextBridge.exposeInMainWorld('endurance', api)
