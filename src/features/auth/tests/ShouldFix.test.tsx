import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../../app/App'
import { AuthProvider } from '../AuthProvider'
import { useAuth } from '../useAuth'
import { mockAuth, session } from './mockAuth'

vi.mock('../api')

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )

describe('M3 review follow-ups (#203)', () => {
  beforeEach(() => vi.resetAllMocks())

  it('tells the person when sign out failed, and they stay signed in', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValue(new Error('network'))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not sign out. You are still signed in. Try again.',
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Board' })).toBeInTheDocument()
  })

  it('clears the sign out failure message on the next try', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce(new Error('b'))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('alert')
    auth.api.signOut.mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not show the sign out failure to the next person who signs in', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValue(new Error('network'))
    auth.api.signInWithPassword.mockImplementation(async () => {
      auth.api.getSession.mockResolvedValue(session('hoa'))
      act(() => auth.emit(session('hoa')))
      return { error: null }
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('alert')
    act(() => auth.emit(null))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    await userEvent.type(await screen.findByLabelText('Email'), 'hoa@acme.test')
    await userEvent.type(await screen.findByLabelText('Password'), 'pw-123456{Enter}')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the sign out failure when the session changes to another person', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockRejectedValue(new Error('network'))
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('alert')
    act(() => auth.emit(session('hoa')))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not bring the failure back when the session ended before the error arrived', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockImplementation(async () => {
      act(() => auth.emit(null))
      throw new Error('late error')
    })
    auth.api.signInWithPassword.mockImplementation(async () => {
      auth.api.getSession.mockResolvedValue(session('hoa'))
      act(() => auth.emit(session('hoa')))
      return { error: null }
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    await userEvent.type(await screen.findByLabelText('Email'), 'hoa@acme.test')
    await userEvent.type(await screen.findByLabelText('Password'), 'pw-123456{Enter}')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not show a sign out failure to the person who took over', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockImplementation(async () => {
      act(() => auth.emit(session('hoa')))
      throw new Error('late error')
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not show a sign out failure to the same person who signed back in meanwhile', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockImplementation(async () => {
      act(() => auth.emit(null))
      act(() => auth.emit(session('minh', 2)))
      throw new Error('late error')
    })
    renderAt('/board')
    await screen.findByRole('heading', { level: 1, name: 'Board' })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stops treating the exit as on purpose when sign out failed, even if the session ended', async () => {
    const auth = mockAuth(session('minh'))
    auth.api.signOut.mockImplementation(async () => {
      act(() => auth.emit(null))
      throw new Error('late error')
    })
    function Probe() {
      const { leftOnPurpose, signOut } = useAuth()
      return (
        <button onClick={() => void signOut()}>{leftOnPurpose ? 'left:true' : 'left:false'}</button>
      )
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'left:false' }))
    expect(await screen.findByRole('button', { name: 'left:false' })).toBeInTheDocument()
  })

  it('logs only the message of an account load error, never its details', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const auth = mockAuth(session('pat'))
    auth.api.loadAccount.mockRejectedValue(
      Object.assign(new Error('permission denied'), { details: 'Key (email)=(pat@acme.test)' }),
    )
    renderAt('/')
    await screen.findByRole('navigation', { name: 'Main' })
    const logged = JSON.stringify(error.mock.calls)
    expect(logged).toContain('permission denied')
    expect(logged).not.toContain('pat@')
    error.mockRestore()
  })

  it('gives the Loading status an accessible name', async () => {
    const auth = mockAuth(null)
    auth.api.getSession.mockReturnValue(new Promise(() => {}))
    renderAt('/board')
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })
})
