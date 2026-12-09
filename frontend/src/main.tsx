import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/figtree'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/montserrat'
import './styles/tokens.css'
import './styles/base.css'
import './i18n'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { ApiError } from './api/client'
import { App } from './App'
import { meKey } from './auth/useMe'

const queries: QueryClient = new QueryClient({
  queryCache: new QueryCache({
    // The session ended in the meantime: show the sign-in page.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) queries.setQueryData(meKey, null)
    },
  }),
})

/** The demo build (vite build --mode demo) answers the API in the browser with made-up data; see src/demo. */
async function start() {
  let banner: ReactNode = null
  if (import.meta.env.MODE === 'demo') {
    const demo = await import('./demo/install')
    const { DemoBanner } = await import('./demo/DemoBanner')
    demo.installDemo()
    banner = <DemoBanner />
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <App />
          {banner}
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
}

void start()
