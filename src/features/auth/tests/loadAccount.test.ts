import { beforeEach, describe, expect, it, vi } from 'vitest'

// The real loadAccount, with the supabase client replaced by canned rows (RLS already limits them).
type Result = { data?: unknown; error?: { message: string } | null }
let profile: Result
let memberships: Result
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const result = () => (table === 'profiles' ? profile : memberships)
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => result(),
        order: async () => result(),
      }
      return chain
    },
  }),
}))

import { loadAccount } from '../api'

const prof = (last_company_id: string | null, is_super_admin = false): Result => ({
  data: { display_name: 'Minh', is_super_admin, last_company_id },
  error: null,
})
const rows = (...r: { company_id: string; role: string }[]): Result => ({ data: r, error: null })

describe('loadAccount (I11)', () => {
  beforeEach(() => {
    profile = prof(null)
    memberships = rows()
  })

  it('takes the role of the company in last_company_id', async () => {
    profile = prof('b')
    memberships = rows({ company_id: 'a', role: 'owner' }, { company_id: 'b', role: 'observer' })
    expect(await loadAccount('u')).toEqual({
      displayName: 'Minh',
      role: 'observer',
      isSuperAdmin: false,
    })
  })

  it('falls back to the first active membership when last_company_id has none', async () => {
    profile = prof('gone')
    memberships = rows({ company_id: 'a', role: 'member' }, { company_id: 'b', role: 'owner' })
    expect((await loadAccount('u')).role).toBe('member')
  })

  it('ignores an archived membership: the read returns active rows only, so it is not there', async () => {
    profile = prof('archived-co')
    memberships = rows({ company_id: 'b', role: 'owner' })
    expect((await loadAccount('u')).role).toBe('owner')
  })

  it('gives role null with no membership, and keeps is_super_admin', async () => {
    profile = prof(null, true)
    expect(await loadAccount('u')).toEqual({ displayName: 'Minh', role: null, isSuperAdmin: true })
  })

  it('throws when the profile .single() read fails', async () => {
    profile = { data: null, error: { message: 'no rows' } }
    await expect(loadAccount('u')).rejects.toEqual({ message: 'no rows' })
  })

  it('throws when the memberships read fails', async () => {
    memberships = { data: null, error: { message: 'boom' } }
    await expect(loadAccount('u')).rejects.toEqual({ message: 'boom' })
  })
})
