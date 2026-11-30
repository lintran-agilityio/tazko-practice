import { createContext, useContext } from 'react'
import type * as api from './api'

export type AuthState = {
  /** True until the stored session and, if signed in, the account are known. Show nothing meanwhile. */
  loading: boolean
  session: api.Session | null
  account: api.Account | null
  signOut: () => Promise<void>
  /** True after the person chose Sign out: the next sign in goes Home, not back to a page. */
  leftOnPurpose: boolean
  /** True when the last Sign out did not end the session: the person is still signed in. */
  signOutFailed: boolean
  /** True while a sign out request runs: ignore more clicks and show that it is processing. */
  signingOut: boolean
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
