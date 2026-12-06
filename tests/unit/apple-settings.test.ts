import { describe, expect, it } from 'vitest'
import { appleSettings } from '../../scripts/apple-settings.mts'

const identity = 'Developer ID Application: Someone (ABCDE12345)'
const key = { APPLE_API_KEY_PATH: '/tmp/AuthKey.p8', APPLE_API_KEY: 'KEYID12345', APPLE_API_ISSUER: 'issuer-uuid' }

describe('the signing settings from the environment', () => {
  it('signs ad hoc when no identity is given', () => {
    expect(appleSettings({})).toBeNull()
    expect(appleSettings({ APPLE_SIGNING_IDENTITY: '', ...key })).toBeNull()
  })

  it('only signs when there is an identity but no API key', () => {
    expect(appleSettings({ APPLE_SIGNING_IDENTITY: identity })).toEqual({ identity, notary: null })
  })

  it('also notarizes when the whole API key is given', () => {
    expect(appleSettings({ APPLE_SIGNING_IDENTITY: identity, ...key })).toEqual({
      identity,
      notary: { keyPath: '/tmp/AuthKey.p8', keyId: 'KEYID12345', issuer: 'issuer-uuid' },
    })
  })

  it('names what is missing when the API key is only partly given', () => {
    expect(() =>
      appleSettings({ APPLE_SIGNING_IDENTITY: identity, APPLE_API_KEY: 'KEYID12345' }),
    ).toThrow(/APPLE_API_KEY_PATH, APPLE_API_ISSUER/)
  })
})
