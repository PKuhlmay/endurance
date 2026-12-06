/** The environments git runs with. All start from the user's, see "User environment". */
import type { Env } from '../environment/shell-env'
import { gitProtocols } from '../start/checks'
import { gitEnvironment } from '../start/git'

/**
 * Nobody can answer a question here, so git and ssh must fail instead of asking: the same rules
 * as for cloning. git also runs without a terminal (see `run.ts`). Credential helpers and the
 * SSH agent still work.
 */
export function quietEnvironment(env: Readonly<Env>): Env {
  return {
    ...gitEnvironment(env),
    GIT_TERMINAL_PROMPT: '0',
    // Set but empty: wins over core.askPass and SSH_ASKPASS, and stands for "none".
    GIT_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GCM_INTERACTIVE: 'never',
  }
}

/** For git that only looks: it writes nothing and fetches nothing. */
export function readEnvironment(env: Readonly<Env>): Env {
  return {
    ...quietEnvironment(env),
    // Without this, `status` rewrites the index, which the watcher would take for a change.
    GIT_OPTIONAL_LOCKS: '0',
    // In a partial clone, looking at a missing object would otherwise download it.
    GIT_NO_LAZY_FETCH: '1',
  }
}

/** For git that changes a repository. */
export function operationEnvironment(env: Readonly<Env>): Env {
  return {
    ...quietEnvironment(env),
    // No editor can be shown: git keeps the message it has prepared.
    GIT_EDITOR: 'true',
    GIT_SEQUENCE_EDITOR: 'true',
    GIT_MERGE_AUTOEDIT: 'no',
    // No remote helpers, also if the repository's config allows them.
    GIT_ALLOW_PROTOCOL: gitProtocols,
  }
}

/** Adds settings that win over every config file. Unlike `-c`, a key may contain "=". */
export function withConfig(env: Readonly<Env>, settings: readonly [string, string][]): Env {
  const before = Number(env.GIT_CONFIG_COUNT ?? '0') || 0
  const result: Env = { ...env, GIT_CONFIG_COUNT: String(before + settings.length) }
  settings.forEach(([key, value], index) => {
    result[`GIT_CONFIG_KEY_${before + index}`] = key
    result[`GIT_CONFIG_VALUE_${before + index}`] = value
  })
  return result
}
