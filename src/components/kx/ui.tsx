import { useEffect, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, X } from 'lucide-react'
import { cn } from '../../lib/utils'

export function PageHeader({ title, subtitle, onBack, actions }: { title: string; subtitle?: string; onBack?: () => void; actions?: ReactNode }) {
  return (
    <div className="safe-top sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-surface px-3 py-3 sm:px-4">
      {onBack && (
        <button type="button" className="icon-btn shrink-0" onClick={onBack} aria-label="back">
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}
      <div className="min-w-0 flex-1 px-1">
        <h2 className="truncate text-base font-bold">{title}</h2>
        {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
      </div>
      {actions}
    </div>
  )
}

export function Card({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mb-4 rounded-2xl border border-line bg-surface p-4', className)}>
      {title && <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">{title}</h3>}
      {children}
    </section>
  )
}

export function Switch({ enabled }: { enabled: boolean }) {
  return (
    <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition', enabled ? 'bg-brand' : 'bg-line')}>
      <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', enabled ? 'left-[22px]' : 'left-0.5')} />
    </span>
  )
}

export function ToggleRow({
  icon,
  label,
  hint,
  enabled,
  onToggle,
  disabled,
}: {
  icon?: ReactNode
  label: string
  hint?: string
  enabled: boolean
  onToggle: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      role="switch"
      aria-checked={enabled}
      className="flex w-full items-center gap-3 rounded-xl py-2.5 text-left disabled:opacity-50"
    >
      {icon && <span className="text-muted">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-4 text-muted">{hint}</span>}
      </span>
      <Switch enabled={enabled} />
    </button>
  )
}

export function NavRow({
  icon,
  label,
  hint,
  onClick,
  danger,
  value,
}: {
  icon?: ReactNode
  label: string
  hint?: string
  onClick: () => void
  danger?: boolean
  value?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left transition hover:bg-hoverbg', danger && 'text-rose-500')}
    >
      {icon && <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/10', danger ? 'bg-rose-500/10 text-rose-500' : 'text-brand')}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{label}</span>
        {hint && <span className="mt-0.5 block truncate text-xs text-muted">{hint}</span>}
      </span>
      {value && <span className="shrink-0 text-xs text-muted">{value}</span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
    </button>
  )
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  columns,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  columns?: number
}) {
  return (
    <div
      className="grid gap-1 rounded-xl bg-hoverbg p-1"
      style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-lg px-2 py-2 text-xs font-semibold transition',
            value === option.value ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Alttan açılan (masaüstünde ortada) pencere. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  z = 80,
  wide,
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  footer?: ReactNode
  z?: number
  wide?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div
      className="fixed inset-0 flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm animate-fade-in sm:items-center sm:p-4"
      style={{ zIndex: z }}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-2xl animate-slide-up sm:rounded-3xl',
          wide ? 'sm:max-w-xl' : 'sm:max-w-md',
        )}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {title && (
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h3 className="min-w-0 truncate text-base font-bold">{title}</h3>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="close">
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="safe-bottom border-t border-line px-5 py-4">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-xs font-semibold text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-4 text-muted">{hint}</span>}
    </label>
  )
}

export function EmptyState({ icon, title, desc }: { icon: ReactNode; title: string; desc?: string }) {
  return (
    <div className="flex flex-col items-center px-8 py-14 text-center">
      <span className="mb-4 text-brand/60">{icon}</span>
      <p className="text-sm font-semibold">{title}</p>
      {desc && <p className="mt-2 max-w-xs text-xs leading-5 text-muted">{desc}</p>}
    </div>
  )
}
