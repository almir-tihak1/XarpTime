import { type CSSProperties, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resetDemo } from './install'

const texts = {
  bs: {
    title: 'Demo',
    text: 'Izmišljeni podaci, bez servera. Promjene ostaju samo u ovom pregledniku i vraćaju se na početne svaki dan.',
    reset: 'Vrati početne podatke',
    hide: 'Sakrij',
  },
  en: {
    title: 'Demo',
    text: 'Made-up data, no server. Changes stay in this browser only and go back to the start every day.',
    reset: 'Reset the data',
    hide: 'Hide',
  },
}

/** Says that this is the demo, with made-up data, and brings the data back to the start. */
export function DemoBanner() {
  const { i18n } = useTranslation()
  const [open, setOpen] = useState(true)
  const t = i18n.language === 'en' ? texts.en : texts.bs
  const box: CSSProperties = {
    position: 'fixed', right: 12, bottom: 12, zIndex: 1000, maxWidth: 360, padding: '10px 12px', borderRadius: 10,
    background: 'var(--fg)', color: 'var(--bg)', font: '13px/1.4 var(--body)', boxShadow: '0 6px 24px rgb(0 0 0 / 0.25)',
  }
  const button: CSSProperties = {
    font: 'inherit', fontWeight: 600, border: 0, borderRadius: 6, padding: '4px 8px', cursor: 'pointer',
    background: 'var(--brand)', color: '#fff',
  }
  if (!open) {
    return <button type="button" style={{ ...box, ...button, padding: '6px 10px' }} onClick={() => setOpen(true)}>{t.title}</button>
  }
  return (
    <aside style={box} aria-label={t.title}>
      <b>{t.title}</b> · {t.text}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" style={button} onClick={resetDemo}>{t.reset}</button>
        <button type="button" style={{ ...button, background: 'transparent', color: 'inherit', textDecoration: 'underline' }} onClick={() => setOpen(false)}>
          {t.hide}
        </button>
      </div>
    </aside>
  )
}
