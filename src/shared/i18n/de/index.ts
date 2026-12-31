import { app } from './app'
import { claude } from './claude'
import { code } from './code'
import { common } from './common'
import { editor } from './editor'
import { files } from './files'
import { git } from './git'
import { jira } from './jira'
import { keyboard } from './keyboard'
import { language } from './language'
import { layout } from './layout'
import { menu } from './menu'
import { problems } from './problems'
import { processes } from './processes'
import { projects } from './projects'
import { search } from './search'
import { start } from './start'
import { state } from './state'
import { terminal } from './terminal'
import { update } from './update'
import { usage } from './usage'

/** One file per area keeps the keys apart; the key of a text starts with the area's name. */
export const areas = {
  common,
  app,
  claude,
  code,
  editor,
  files,
  git,
  jira,
  keyboard,
  language,
  layout,
  menu,
  problems,
  processes,
  projects,
  search,
  start,
  state,
  terminal,
  update,
  usage,
} as const

export const de = {
  ...common,
  ...app,
  ...claude,
  ...code,
  ...editor,
  ...files,
  ...git,
  ...jira,
  ...keyboard,
  ...language,
  ...layout,
  ...menu,
  ...problems,
  ...processes,
  ...projects,
  ...search,
  ...start,
  ...state,
  ...terminal,
  ...update,
  ...usage,
} as const
