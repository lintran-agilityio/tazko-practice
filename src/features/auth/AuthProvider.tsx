import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as api from './api'
import { AuthContext } from './useAuth'

const emptyAccount = (email: string): api.Account => ({
  displayName: email.split('@')[0] ?? '',
  role: null,
  isSuperAdmin: false,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [known, setKnown] = useState(false)
  const [leftOnPurpose, setLeftOnPurpose] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const signingOutNow = useRef(false) // read synchronously so a fast double click cannot start two
  // Who is signed in right now, readable from callbacks that outlive a render.
  const currentUserId = useRef<string | null>(null)
  // Counts sessions: it goes up whenever a session ends or another person takes over, even for the same
  // email, so a late sign out error can tell whether it still belongs to the session it was started in.
  const sessionEpoch = useRef(0)
  const [session, setSession] = useState<api.Session | null>(null)
  const [account, setAccount] = useState<{ userId: string; value: api.Account } | null>(null)

  useEffect(() => {
    let live = true
    // getSession only fills the gap before the first auth event; after that it is stale.
    let settled = false
    const unsubscribe = api.onAuthChange((s) => {
      if (!live) return
      settled = true
      if (s) setLeftOnPurpose(false)
      // A sign out failure belongs to one session: it ends with that session or when another person takes over.
      if (!s || (currentUserId.current && currentUserId.current !== s.userId)) {
        setSignOutFailed(false)
        sessionEpoch.current += 1
        // The session ended, so no sign out of it is still running as far as the next person is concerned.
        signingOutNow.current = false
        setSigningOut(false)
      }
      currentUserId.current = s?.userId ?? null
      setSession((prev) => (prev?.userId === s?.userId && prev?.email === s?.email ? prev : s))
      setKnown(true)
    })
    api.getSession().then(
      (s) => {
        if (!live || settled) return
        settled = true
        currentUserId.current = s?.userId ?? null
        if (s) setLeftOnPurpose(false)
        setSession(s)
        setKnown(true)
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
  const signOut = async () => {
    if (signingOutNow.current) return
    signingOutNow.current = true
    setSigningOut(true)
    setLeftOnPurpose(true)
    setSignOutFailed(false)
    const startedIn = sessionEpoch.current
    let ended = false
    try {
      await api.signOut()
      ended = true
    } catch {
      // The fallback ends whoever is signed in now. If the session changed while the request ran,
      // that is someone who did not ask, so leave them alone.
      if (sessionEpoch.current !== startedIn) return
      try {
        await api.signOut('local')
        ended = true
      } catch {
        // Still signed in; signOutFailed tells the person.
      }
    } finally {
      // Release the busy state only if this is still the session that asked. When the session ended or changed,
      // onAuthChange already released it, and a late answer must not free the next session's own sign out.
      if (sessionEpoch.current === startedIn) {
        signingOutNow.current = false
        setSigningOut(false)
      }
      // A sign out that did not happen must not make a later expiry forget the page.
      if (!ended) {
        setLeftOnPurpose(false)
        // Warn only the session that asked: if it ended or someone took over before the error arrived,
        // there is nothing left to warn about.
        if (currentUserId.current && sessionEpoch.current === startedIn) setSignOutFailed(true)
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
