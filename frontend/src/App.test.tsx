import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me, UserRole } from './api/client'
import { App } from './App'
import i18n from './i18n'

interface Call { method: string; path: string; body: unknown; header: string | null }

/** A small stand-in for the API: one person, remembered sign-in and language. */
function fakeApi(options: { signedIn?: UserRole; language?: string; serverDown?: boolean; languageFails?: boolean; published?: boolean } = {}) {
  const calls: Call[] = []
  const person = (role: UserRole): Me => ({ id: '1', name: `Test ${role}`, email: `${role}@test.local`, role, language: options.language ?? 'bs' })
  let me = options.signedIn ? person(options.signedIn) : null
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (options.serverDown) throw new TypeError('Failed to fetch')
    const body = init.body ? JSON.parse(init.body as string) : undefined
    calls.push({ method: init.method!, path, body, header: new Headers(init.headers).get('X-Xarp-Time') })
    switch (`${init.method} ${path}`) {
      case 'GET /api/auth/me': return me ? json(me) : new Response(null, { status: 401 })
      // The published app offers only Microsoft; a developer's computer only the list of people.
      case 'GET /api/auth/methods': return json(options.published ? { microsoft: true, dev: false } : { microsoft: false, dev: true })
      case 'GET /api/auth/dev-users': return json([
        { email: 'admin@test.local', name: 'Test admin', role: 'admin' },
        { email: 'employee@test.local', name: 'Test employee', role: 'employee' },
      ])
      case 'POST /api/auth/dev-login': me = person(body.email.split('@')[0]); return json(me)
      case 'POST /api/auth/logout': me = null; return new Response(null, { status: 204 })
      case 'PUT /api/auth/me/language':
        if (options.languageFails) return new Response(null, { status: 500 })
        me = { ...me!, language: body.language }
        return json(me)
      default: return new Response(null, { status: 404 })
    }
  })
  return calls
}

function open(path = '/') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
    </QueryClientProvider>,
  )
}

const menu = () => screen.findByRole('navigation')
const linkNames = async () => within(await menu()).getAllByRole('link').map((link) => link.textContent)

beforeEach(async () => { await i18n.changeLanguage('bs') })

describe('sign-in', () => {
  it('opens the app after a person is chosen', async () => {
    const calls = fakeApi()
    open()
    await userEvent.click(await screen.findByRole('button', { name: /Test employee/ }))
    expect(await screen.findByRole('heading', { name: 'Radno vrijeme' })).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/api/auth/dev-login')?.body).toEqual({ email: 'employee@test.local' })
  })

  it('returns to the sign-in page after signing out', async () => {
    fakeApi({ signedIn: 'employee' })
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Odjava' }))
    expect(await screen.findByRole('heading', { name: 'Prijava' })).toBeInTheDocument()
  })

  it('says so when the server does not answer', async () => {
    fakeApi({ serverDown: true })
    open()
    expect(await screen.findByText('Server ne odgovara.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pokušaj ponovo' })).toBeInTheDocument()
  })

  it('sends the protection header with every request', async () => {
    const calls = fakeApi()
    open()
    await userEvent.click(await screen.findByRole('button', { name: /Test admin/ }))
    await menu()
    expect(calls.length).toBeGreaterThan(2)
    expect(calls.every((c) => c.header === '1')).toBe(true)
  })

  it('in the published app offers Microsoft sign-in, coming back to the same page', async () => {
    fakeApi({ published: true })
    open('/vacation')
    const link = await screen.findByRole('link', { name: /Prijavi se Microsoft nalogom/ })
    expect(link).toHaveAttribute('href', '/api/auth/microsoft?returnUrl=%2Fvacation')
    expect(screen.queryByRole('button', { name: /Test admin/ })).not.toBeInTheDocument()
  })

  it('says why Microsoft sign-in did not let someone in', async () => {
    fakeApi({ published: true })
    open('/?signin=unknown')
    expect(await screen.findByRole('alert')).toHaveTextContent('Ovaj Microsoft nalog nije dodan u aplikaciju.')
    expect(await screen.findByRole('link', { name: /Prijavi se Microsoft nalogom/ })).toHaveAttribute('href', '/api/auth/microsoft?returnUrl=%2F')
  })
})

describe('menu', () => {
  it('shows an employee only their own pages', async () => {
    fakeApi({ signedIn: 'employee' })
    open()
    expect(await linkNames()).toEqual(['Radno vrijeme', 'Odmor', 'Prekovremeni', 'Provjere', 'Izvještaji'])
    expect(screen.queryByText('Administracija')).not.toBeInTheDocument()
  })

  it('shows an admin everything', async () => {
    fakeApi({ signedIn: 'admin' })
    open()
    expect(await linkNames()).toEqual(['Radno vrijeme', 'Odmor', 'Prekovremeni', 'Provjere', 'Izvještaji', 'Zahtjevi', 'Zaključavanje', 'Zadaci', 'Osobe', 'Postavke', 'Historija'])
  })

  it('does not open an admin page for an employee who types the address', async () => {
    fakeApi({ signedIn: 'employee' })
    open('/settings')
    expect(await screen.findByText('Ovu stranicu može otvoriti samo admin.')).toBeInTheDocument()
  })

  it('says so when a page does not exist', async () => {
    fakeApi({ signedIn: 'employee' })
    open('/nothing-here')
    expect(await screen.findByText('Ova stranica ne postoji.')).toBeInTheDocument()
  })
})

describe('language', () => {
  it('uses the language saved on the account', async () => {
    fakeApi({ signedIn: 'employee', language: 'en' })
    open()
    expect(await screen.findByRole('heading', { name: 'Working hours' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('en')
  })

  it('saves a changed language on the account', async () => {
    const calls = fakeApi({ signedIn: 'employee' })
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'English' }))
    expect(await screen.findByRole('heading', { name: 'Working hours' })).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ language: 'en' })
  })

  it('says so when the language could not be saved', async () => {
    fakeApi({ signedIn: 'employee', languageFails: true })
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'English' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('can be changed before sign-in', async () => {
    const calls = fakeApi()
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'English' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })
})
