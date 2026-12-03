import { createContext, useContext } from 'react'

export const ToastContext = createContext<(text: string) => void>(() => {})

/** Shows a short message at the bottom of the screen, such as "Saved". */
export function useToast() {
  return useContext(ToastContext)
}
