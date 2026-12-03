import css from './MessagePage.module.css'

export function MessagePage({ text, action }: { text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className={css.page}>
      <p>{text}</p>
      {action && <button type="button" className="btn" onClick={action.run}>{action.label}</button>}
    </div>
  )
}
