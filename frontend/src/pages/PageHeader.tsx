import type { ReactNode } from 'react'
import css from './PageHeader.module.css'

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className={css.header}>
      <h1>{title}</h1>
      {children}
    </header>
  )
}
