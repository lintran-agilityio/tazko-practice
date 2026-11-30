import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../../app/App'
import { mockAuth, session } from './mockAuth'

vi.mock('../api')

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )

describe('Sign out while the request runs (#205)', () => {
  beforeEach(() => vi.resetAllMocks())

  it('disables the button and shows "Signing out…" until the request ends', async () => {
    const auth = mockAuth(session('minh'))
    let finish: () => void = () => {}
    auth.api.signOut.mockReturnValue(new Promise<void>((r) => (finish = r)))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    const busy = await screen.findByRole('button', { name: 'Signing out…' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      auth.api.getSession.mockResolvedValue(null)
      auth.emit(null)
      finish()
    })
  })

  it('sends one request for a double click', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockReturnValue(new Promise<void>(() => {}))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    const button = screen.getByRole('button', { name: 'Sign out' })
    await userEvent.dblClick(button)
    expect(auth.api.signOut).toHaveBeenCalledTimes(1)
  })

  it('enables the button again, with the failure message, when sign out fails', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValue(new Error('network'))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled()
  })
})
