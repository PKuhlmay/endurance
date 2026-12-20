import { app } from './app'
import { claude } from './claude'
import { code } from './code'
import { common } from './common'
import { editor } from './editor'
import { files } from './files'
import { git } from './git'
import { jira } from './jira'
import { layout } from './layout'
import { problems } from './problems'
import { projects } from './projects'
import { search } from './search'
import { start } from './start'
import { state } from './state'
import { terminal } from './terminal'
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
  layout,
  problems,
  projects,
  search,
  start,
  state,
  terminal,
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
  ...layout,
  ...problems,
  ...projects,
  ...search,
  ...start,
  ...state,
  ...terminal,
  ...usage,
} as const
