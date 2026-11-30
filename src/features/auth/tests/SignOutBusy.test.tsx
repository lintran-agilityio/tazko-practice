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

  it('gives the next person a working button when the session ended before the request answered', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockReturnValue(new Promise<void>(() => {}))
    auth.api.signInWithPassword.mockImplementation(async () => {
      auth.api.getSession.mockResolvedValue(session('hoa'))
      act(() => auth.emit(session('hoa')))
      return { error: null }
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('button', { name: 'Signing out…' })
    act(() => auth.emit(null))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    await userEvent.type(await screen.findByLabelText('Email'), 'hoa@acme.test')
    await userEvent.type(await screen.findByLabelText('Password'), 'pw-123456{Enter}')
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeEnabled()
  })

  it('keeps the button of the new session busy when an old sign out answers late', async () => {
    const auth = mockAuth(session('minh'))
    let finishOld: () => void = () => {}
    let calls = 0
    auth.api.signOut.mockImplementation(() => {
      calls += 1
      if (calls === 1) return new Promise<void>((r) => (finishOld = r))
      return new Promise<void>(() => {}) // the new session own request keeps running
    })
    auth.api.signInWithPassword.mockImplementation(async () => {
      auth.api.getSession.mockResolvedValue(session('hoa'))
      act(() => auth.emit(session('hoa')))
      return { error: null }
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    act(() => auth.emit(null))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    await userEvent.type(await screen.findByLabelText('Email'), 'hoa@acme.test')
    await userEvent.type(await screen.findByLabelText('Password'), 'pw-123456{Enter}')
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    await screen.findByRole('button', { name: 'Signing out…' })
    await act(async () => finishOld())
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled()
  })

  it('does not sign out the new person when an old sign out fails late', async () => {
    const auth = mockAuth(session('minh'))
    let failOld: () => void = () => {}
    auth.api.signOut.mockImplementation((scope?: 'local') => {
      if (scope === 'local') return Promise.resolve() // the fallback: it would end whoever is signed in
      return new Promise<void>((_, reject) => (failOld = () => reject(new Error('network'))))
    })
    auth.api.signInWithPassword.mockImplementation(async () => {
      auth.api.getSession.mockResolvedValue(session('hoa'))
      act(() => auth.emit(session('hoa')))
      return { error: null }
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    act(() => auth.emit(null))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    await userEvent.type(await screen.findByLabelText('Email'), 'hoa@acme.test')
    await userEvent.type(await screen.findByLabelText('Password'), 'pw-123456{Enter}')
    await screen.findByRole('navigation', { name: 'Main' })
    await act(async () => failOld())
    expect(auth.api.signOut).not.toHaveBeenCalledWith('local')
  })

  it('drops the failure message when the same person gets a new session without a sign out in between', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValue(new Error('network'))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('alert')
    act(() => auth.emit(session('minh', 2)))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled()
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
