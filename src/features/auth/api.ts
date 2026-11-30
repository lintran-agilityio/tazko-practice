import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/** The only auth file that talks to supabase-js. Everything else goes through these functions. */
export type Session = { userId: string; sessionId: string; email: string }
export type Role = 'owner' | 'member' | 'observer'
export type Account = { displayName: string; role: Role | null; isSuperAdmin: boolean }

// Created on first use so importing this module never needs the environment.
let client: SupabaseClient | null = null
const supabase = (): SupabaseClient => {
  client ??= createClient(
    import.meta.env.VITE_SUPABASE_URL as string,
    import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  )
  return client
}

/**
 * Signing in twice gives two sessions of the same person. The session_id claim of the access token
 * tells them apart and stays the same when the token is refreshed. Without it, fall back to the user id.
 */
function sessionIdOf(accessToken: string | undefined, userId: string): string {
  try {
    const payload = (accessToken ?? '').split('.')[1] ?? ''
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown }
    if (typeof claims.session_id === 'string') return claims.session_id
  } catch {
    // Not a readable token: use the fallback below.
  }
  return userId
}

const toSession = (
  s: { access_token?: string; user: { id: string; email?: string } } | null,
): Session | null =>
  s
    ? { userId: s.user.id, sessionId: sessionIdOf(s.access_token, s.user.id), email: s.user.email ?? '' }
    : null

export async function getSession(): Promise<Session | null> {
  const { data } = await supabase().auth.getSession()
  return toSession(data.session)
}

/** Calls back on sign in, sign out, expiry and refresh. Returns the unsubscribe function. */
export function onAuthChange(cb: (s: Session | null) => void): () => void {
  const { data } = supabase().auth.onAuthStateChange((_event, s) => cb(toSession(s)))
  return () => data.subscription.unsubscribe()
}

export type SignInError = {
  kind: 'invalid_credentials' | 'refused' | 'other'
  message: string
}

const NOT_RIGHT = 'The email or password is not right'
/**
 * Maps by HTTP status, never by message text. The access token hook's 403 shows the same
 * generic message as a wrong password. The hook's raw `email_domain_not_allowed: ...` text
 * still reaches the network response for a caller who proved the password; the browser never
 * shows it (G-20; its own message is M3b).
 */
export function mapSignInError(status: number | undefined): SignInError {
  if (status === 400) return { kind: 'invalid_credentials', message: NOT_RIGHT }
  if (status === 403) return { kind: 'refused', message: NOT_RIGHT }
  return { kind: 'other', message: 'Could not sign in. Try again' }
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<{ error: SignInError | null }> {
  const { error } = await supabase().auth.signInWithPassword({ email, password })
  return { error: error ? mapSignInError(error.status) : null }
}

/**
 * The default scope is global on purpose: it revokes the refresh tokens on every device.
 * `local` ends this browser's session only, as a fallback when the server call fails.
 * supabase-js returns network and 5xx failures as `{ error }` and does not throw, so rethrow
 * here or the caller's fallback never runs.
 */
export async function signOut(scope?: 'local'): Promise<void> {
  const { error } = await supabase().auth.signOut(scope ? { scope } : undefined)
  if (error) throw error
}

/** The role comes from last_company_id, else the first active membership (I11). RLS limits the rows. */
export async function loadAccount(userId: string): Promise<Account> {
  const sb = supabase()
  const [profile, memberships] = await Promise.all([
    sb
      .from('profiles')
      .select('display_name, is_super_admin, last_company_id')
      .eq('id', userId)
      .single(),
    sb
      .from('memberships')
      .select('company_id, role')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
  ])
  if (profile.error) throw profile.error
  if (memberships.error) throw memberships.error
  const rows = memberships.data as { company_id: string; role: Role }[]
  const current = rows.find((m) => m.company_id === profile.data.last_company_id) ?? rows[0]
  return {
    displayName: profile.data.display_name,
    role: current?.role ?? null,
    isSuperAdmin: profile.data.is_super_admin,
  }
}

let warned = false

/**
 * Company domains from VITE_ALLOWED_EMAIL_DOMAINS (comma separated, read at build/start time).
 * A hint only; the database decides (G-20). An empty list switches the hint off, so say so in dev.
 */
export function allowedDomains(): string[] {
  const list = ((import.meta.env.VITE_ALLOWED_EMAIL_DOMAINS as string | undefined) ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
  if (list.length === 0 && import.meta.env.DEV && !warned) {
    warned = true
    console.warn(
      'VITE_ALLOWED_EMAIL_DOMAINS is not set, so the company domain hint on Sign in is off. ' +
        'Set it in .env and restart the dev server.',
    )
  }
  return list
}
