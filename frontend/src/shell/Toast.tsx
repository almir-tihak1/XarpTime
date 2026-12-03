import { useCallback, useEffect, useState, type ReactNode } from 'react'
import css from './Toast.module.css'
import { ToastContext } from './useToast'

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ text: string; at: number } | null>(null)
  const show = useCallback((text: string) => setMessage({ text, at: Date.now() }), [])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 3500)
    return () => clearTimeout(timer)
  }, [message])

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className={css.place} role="status" aria-live="polite">
        {message && <div key={message.at} className={css.toast}>{message.text}</div>}
      </div>
    </ToastContext.Provider>
  )
}
