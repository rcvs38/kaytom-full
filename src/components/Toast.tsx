import { CheckCircle2, X, AlertCircle } from 'lucide-react'
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

interface ToastItem {
  id: number
  message: string
  kind: 'success' | 'error'
}

interface ToastContextValue {
  show: (message: string, kind?: 'success' | 'error') => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const show = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random()
    setItems((previous) => [...previous, { id, message, kind }])
    window.setTimeout(() => setItems((previous) => previous.filter((item) => item.id !== id)), 3600)
  }, [])

  const value = useMemo(() => ({ show }), [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4 safe-bottom">
        {items.map((item) => (
          <div
            key={item.id}
            className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-sm shadow-card animate-slide-up"
          >
            {item.kind === 'success' ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-brand" />
            ) : (
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-500" />
            )}
            <span>{item.message}</span>
            <button
              type="button"
              className="ml-auto text-muted hover:text-ink"
              onClick={() => setItems((previous) => previous.filter((entry) => entry.id !== item.id))}
              aria-label="close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside ToastProvider')
  return context
}
