/**
 * The demo build has no server: every request to /api is answered in the browser by server.ts, from sample data
 * kept in this browser's storage. A fresh sample is made every day, and the banner can bring it back at any time.
 */
import { dayOf } from './calendar'
import type { Db } from './model'
import { seed } from './seed'
import { handle, type Session } from './server'

const storageKey = 'xarp-time-demo'
// Raised when the sample changes, so browsers that already have the old one get the new one at once.
const version = 2

interface Stored { version: number; db: Db; userId: string | null }

function load(now: number): Session {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Stored | null
    if (stored?.version === version && stored.db.seededOn === dayOf(now)) return { db: stored.db, userId: stored.userId }
  } catch {
    // Unreadable: start again.
  }
  return { db: seed(now), userId: null }
}

function save(session: Session) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ version, db: session.db, userId: session.userId } satisfies Stored))
  } catch {
    // Private window or full storage: the demo still works until the page is reloaded.
  }
}

export function resetDemo() {
  try {
    localStorage.removeItem(storageKey)
  } catch {
    // Nothing stored.
  }
  window.location.reload()
}

/** A short wait, so the pages show their loading states as with a real server. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 60))

export function installDemo() {
  const session = load(Date.now())
  save(session)
  const realFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init)

    const method = (init?.method ?? 'GET').toUpperCase()
    let body = {}
    if (typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body)
      } catch {
        return new Response(null, { status: 400 })
      }
    }
    await pause()
    const lines = session.db.nextLine
    const reply = handle(session, method, url.pathname.slice(4), url.searchParams, body, Date.now())
    if (method !== 'GET' || session.db.nextLine !== lines) save(session)
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
