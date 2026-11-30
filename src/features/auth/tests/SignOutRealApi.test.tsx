import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthRetryableFetchError } from '@supabase/auth-js'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../../app/App'

// The real api.ts runs; only supabase-js is replaced, and it behaves like the real one:
// a network failure is RETURNED as { error }, never thrown.
const user = { id: 'id-minh', email: 'minh@acme.test' }
const supaSignOut = vi.fn()
let emit: ((e: string, s: { user: typeof user } | null) => void) | null = null
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user } } }),
      onAuthStateChange: (cb: typeof emit) => {
        emit = cb
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
      signOut: supaSignOut,
    },
    // loadAccount fails here, which the footer tolerates.
    from: () => {
      throw new Error('no db in this test')
    },
  }),
}))

describe('a sign out that supabase-js reports as { error } (real api)', () => {
  beforeEach(() => supaSignOut.mockReset())

  it('falls back to signOut local and ends up on Sign in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    supaSignOut
      .mockResolvedValueOnce({ error: new AuthRetryableFetchError('Failed to fetch', 0) })
      .mockImplementationOnce(async () => {
        act(() => emit?.('SIGNED_OUT', null))
        return { error: null }
      })
    render(
      <MemoryRouter initialEntries={['/board']}>
        <App />
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(supaSignOut).toHaveBeenCalledTimes(2)
    expect(supaSignOut).toHaveBeenLastCalledWith({ scope: 'local' })
  })
})
