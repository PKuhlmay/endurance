// What the environment says about signing and notarizing, as plain data.

export interface AppleSettings {
  /** The name of the certificate, e.g. "Developer ID Application: Name (TEAMID)". */
  identity: string
  /** The App Store Connect API key for notarizing, or null: then the build is signed only. */
  notary: { keyPath: string; keyId: string; issuer: string } | null
}

const keyVariables = ['APPLE_API_KEY_PATH', 'APPLE_API_KEY', 'APPLE_API_ISSUER'] as const

/** Null when no identity is given: the build is then signed ad hoc, for this Mac only. */
export function appleSettings(env: NodeJS.ProcessEnv): AppleSettings | null {
  const identity = env.APPLE_SIGNING_IDENTITY
  if (!identity) return null

  const missing = keyVariables.filter((name) => !env[name])
  if (missing.length === keyVariables.length) return { identity, notary: null }
  if (missing.length > 0) {
    throw new Error(`The API key for notarizing is only partly given, missing: ${missing.join(', ')}`)
  }
  return {
    identity,
    notary: {
      keyPath: env.APPLE_API_KEY_PATH ?? '',
      keyId: env.APPLE_API_KEY ?? '',
      issuer: env.APPLE_API_ISSUER ?? '',
    },
  }
}
