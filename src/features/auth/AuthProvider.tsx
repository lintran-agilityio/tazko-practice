import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as api from './api'
import { AuthContext } from './useAuth'

const emptyAccount = (email: string): api.Account => ({
  displayName: email.split('@')[0] ?? '',
  role: null,
  isSuperAdmin: false,
})

/** One sign out attempt, tied to the session that asked. Everything the screens need is derived from it. */
type SignOutRun = { sessionId: string; status: 'running' | 'failed' | 'done' }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [known, setKnown] = useState(false)
  const [session, setSession] = useState<api.Session | null>(null)
  const [account, setAccount] = useState<{ userId: string; value: api.Account } | null>(null)
  const [run, setRun] = useState<SignOutRun | null>(null)
  // The most recent session seen, kept after it ends: it says which session a sign out was about.
  const [lastSessionId, setLastSessionId] = useState<string | null>(null)
  // The session that is live right now, readable from a sign out that outlives a render.
  const liveSessionId = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    // getSession only fills the gap before the first auth event; after that it is stale.
    let settled = false
    const take = (s: api.Session | null) => {
      settled = true
      liveSessionId.current = s?.sessionId ?? null
      if (s) setLastSessionId(s.sessionId)
      setSession((prev) =>
        prev?.sessionId === s?.sessionId && prev?.userId === s?.userId && prev?.email === s?.email ? prev : s,
      )
      setKnown(true)
    }
    const unsubscribe = api.onAuthChange((s) => {
      if (live) take(s)
    })
    api.getSession().then(
      (s) => {
        if (live && !settled) take(s)
      },
      () => {
        if (live && !settled) setKnown(true)
      },
    )
    return () => {
      live = false
      unsubscribe()
    }
  }, [])

  const userId = session?.userId
  const sessionId = session?.sessionId
  // A sign out belongs to one session: when the session ends or another one starts, it simply stops
  // matching, so there is nothing to reset.
  const mine = sessionId && run?.sessionId === sessionId ? run : null
  const signingOut = mine?.status === 'running'
  const signOutFailed = mine?.status === 'failed'
  // Signed out on purpose: the session that just ended is the one that asked, and its sign out did not fail.
  const leftOnPurpose =
    !session && run !== null && run.sessionId === lastSessionId && run.status !== 'failed'

  const signOut = async () => {
    if (!sessionId || signingOut) return
    // Only touches the run of the session that asked; a late answer cannot change a newer session's run.
    const mark = (status: SignOutRun['status']) =>
      setRun((prev) => (prev?.sessionId === sessionId ? { sessionId, status } : prev))
    setRun({ sessionId, status: 'running' })
    try {
      await api.signOut()
      mark('done')
    } catch {
      // The fallback ends whoever is signed in now. If that is no longer the person who asked, leave them alone.
      if (liveSessionId.current !== sessionId) return mark('failed')
      try {
        await api.signOut('local')
        mark('done')
      } catch {
        mark('failed') // still signed in: the footer tells the person
      }
    }
  }
  const email = session?.email ?? ''
  useEffect(() => {
    if (!userId) return
    let live = true
    api.loadAccount(userId).then(
      (value) => live && setAccount({ userId, value }),
      (err: unknown) => {
        if (!live) return
        // The footer still shows the email local part with no role chip. Log the cause only, not the email.
        console.error('Could not load the account', err instanceof Error ? err.message : 'unknown error')
        setAccount({ userId, value: emptyAccount(email) })
      },
    )
    return () => {
      live = false
    }
  }, [userId, email])

  const current = session && account?.userId === session.userId ? account.value : null
  const loading = !known || (session !== null && current === null)

  return (
    <AuthContext value={{ loading, session, account: current, signOut, leftOnPurpose, signOutFailed, signingOut }}>
      {children}
    </AuthContext>
  )
}
