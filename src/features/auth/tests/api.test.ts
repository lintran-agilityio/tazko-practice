import { AuthRetryableFetchError } from '@supabase/auth-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The real api.ts, with supabase-js replaced: sign-in errors are mapped by status and code,
// never by message text (M3, owner decision).
const signIn = vi.fn()
const supaSignOut = vi.fn()
const supaGetSession = vi.fn()
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { signInWithPassword: signIn, signOut: supaSignOut, getSession: supaGetSession },
  }),
}))

import { allowedDomains, getSession, signInWithPassword, signOut } from '../api'

const jwt = (claims: object) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`

describe('getSession', () => {
  // Two sign ins of the same person are two sessions: the app tells them apart by session_id.
  it('returns the session_id claim of the access token as sessionId', async () => {
    supaGetSession.mockResolvedValue({
      data: { session: { access_token: jwt({ session_id: 'abc-123' }), user: { id: 'u1', email: 'a@b.co' } } },
    })
    expect(await getSession()).toEqual({ userId: 'u1', sessionId: 'abc-123', email: 'a@b.co' })
  })

  it('falls back to the user id when the token has no session_id', async () => {
    supaGetSession.mockResolvedValue({
      data: { session: { access_token: jwt({}), user: { id: 'u1', email: 'a@b.co' } } },
    })
    expect((await getSession())?.sessionId).toBe('u1')
  })

  it('returns null when signed out', async () => {
    supaGetSession.mockResolvedValue({ data: { session: null } })
    expect(await getSession()).toBeNull()
  })
})

describe('signOut', () => {
  beforeEach(() => supaSignOut.mockReset())

  // supabase-js returns { error } on a network or 5xx failure; it does not throw.
  it('rejects when supabase-js returns an error, so callers can fall back', async () => {
    const error = new AuthRetryableFetchError('Failed to fetch', 0)
    supaSignOut.mockResolvedValue({ error })
    await expect(signOut()).rejects.toBe(error)
  })

  it('resolves on success and passes the scope through', async () => {
    supaSignOut.mockResolvedValue({ error: null })
    await signOut('local')
    expect(supaSignOut).toHaveBeenCalledWith({ scope: 'local' })
  })
})

const fail = (status: number | undefined, code: string | undefined, message: string) =>
  signIn.mockResolvedValue({ data: {}, error: { status, code, message } })

describe('signInWithPassword error mapping', () => {
  beforeEach(() => signIn.mockReset())

  it('returns no error on success', async () => {
    signIn.mockResolvedValue({ data: {}, error: null })
    expect(await signInWithPassword('a@b.co', 'pw')).toEqual({ error: null })
  })

  it('maps 400 invalid credentials to the generic message', async () => {
    fail(400, 'invalid_credentials', 'anything')
    expect(await signInWithPassword('a@b.co', 'pw')).toEqual({
      error: { kind: 'invalid_credentials', message: 'The email or password is not right' },
    })
  })

  it('maps by status, not by message text', async () => {
    fail(400, undefined, 'Invalid login credentials')
    expect((await signInWithPassword('a@b.co', 'pw')).error?.kind).toBe('invalid_credentials')
    fail(400, undefined, 'Something unrelated')
    expect((await signInWithPassword('a@b.co', 'pw')).error?.kind).toBe('invalid_credentials')
  })

  it.each([
    [422, 'weak_password'],
    [422, undefined],
    [400, 'weak_password'],
  ])('keeps password rules out of sign in: %s %s (M3b)', async (status, code) => {
    fail(status, code, 'x')
    const { error } = await signInWithPassword('a@b.co', 'pw')
    if (status === 422) {
      expect(error).toEqual({ kind: 'other', message: 'Could not sign in. Try again' })
    } else {
      expect(error?.kind).toBe('invalid_credentials')
    }
    expect(JSON.stringify(error)).not.toMatch(/uppercase|digit|special/)
  })

  it('keeps the access token hook 403 generic, without its text', async () => {
    fail(403, 'unexpected_failure', 'email_domain_not_allowed: Use your company account')
    const { error } = await signInWithPassword('a@b.co', 'pw')
    expect(error).toEqual({
      kind: 'refused',
      message: 'The email or password is not right',
    })
    expect(JSON.stringify(error)).not.toContain('domain')
    expect(JSON.stringify(error)).not.toContain('email_domain_not_allowed')
  })

  it('maps a network failure or a server error to a try again message', async () => {
    fail(undefined, undefined, 'Failed to fetch')
    expect((await signInWithPassword('a@b.co', 'pw')).error).toEqual({
      kind: 'other',
      message: 'Could not sign in. Try again',
    })
    fail(500, undefined, 'boom')
    expect((await signInWithPassword('a@b.co', 'pw')).error?.kind).toBe('other')
  })
})

describe('allowedDomains (G-20 hint, real api.ts)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns trimmed, lowercase domains from VITE_ALLOWED_EMAIL_DOMAINS', () => {
    vi.stubEnv('VITE_ALLOWED_EMAIL_DOMAINS', ' Acme.test, b.test ')
    expect(allowedDomains()).toEqual(['acme.test', 'b.test'])
  })

  it.each(['', ' , '])('returns [] when the variable is %j', (value) => {
    vi.stubEnv('VITE_ALLOWED_EMAIL_DOMAINS', value)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(allowedDomains()).toEqual([])
  })

  it('warns once in dev when the list is empty, so a missing hint is not silent', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_ALLOWED_EMAIL_DOMAINS', '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fresh = await import('../api')
    fresh.allowedDomains()
    fresh.allowedDomains()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('VITE_ALLOWED_EMAIL_DOMAINS')
  })
})
