import { useEffect, useRef, type ReactNode } from 'react'
import { create } from 'zustand'

interface Opts { title: string; body?: ReactNode; ok?: string; cancel?: string | null; tone?: 'danger' | 'warn' | 'normal' }
interface D extends Opts { resolve: (v: boolean) => void }
const useDialog = create<{ d: D | null }>(() => ({ d: null }))

/** App-styled replacement for confirm()/alert(). Resolves true on OK. Pass cancel: null for a single-button notice. */
export function ask(o: Opts): Promise<boolean> {
  return new Promise(resolve => useDialog.setState({ d: { ...o, resolve } }))
}

export function DialogHost() {
  const d = useDialog(s => s.d)
  const okRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!d) return
    okRef.current?.focus()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false) }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [d])
  if (!d) return null
  function close(v: boolean) { useDialog.setState({ d: null }); d!.resolve(v) }
  return (
    <div className="dlg-back" onClick={() => close(false)}>
      <div className={'dlg ' + (d.tone || 'normal')} role="alertdialog" aria-modal="true" aria-labelledby="dlg-t" onClick={e => e.stopPropagation()}>
        {d.tone && d.tone !== 'normal' && <div className="dlg-ic">{d.tone === 'danger' ? '!' : '⚠'}</div>}
        <h2 id="dlg-t">{d.title}</h2>
        {d.body && <div className="dlg-body">{d.body}</div>}
        <div className="dlg-btns">
          {d.cancel !== null && <button className="btn" onClick={() => close(false)}>{d.cancel || 'Cancel'}</button>}
          <button ref={okRef} className={'btn ' + (d.tone === 'danger' ? 'danger' : 'primary')} onClick={() => close(true)}>{d.ok || 'OK'}</button>
        </div>
      </div>
    </div>
  )
}
