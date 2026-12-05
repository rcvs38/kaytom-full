import { cn } from '../lib/utils'

interface AvatarProps {
  src?: string
  name: string
  size?: 'sm' | 'md' | 'lg' | 'xl' | '3xl'
  online?: boolean
  className?: string
}

const sizes = {
  sm: 'h-9 w-9 text-xs',
  md: 'h-12 w-12 text-sm',
  lg: 'h-16 w-16 text-lg',
  xl: 'h-28 w-28 text-3xl',
  '3xl': 'h-40 w-40 text-5xl',
}

export function Avatar({ src, name, size = 'md', online, className }: AvatarProps) {
  return (
    <div className={cn('relative shrink-0', className)}>
      {src ? (
        <img
          src={src}
          alt={name}
          className={cn('rounded-full object-cover ring-2 ring-surface', sizes[size])}
          onError={(event) => {
            event.currentTarget.style.display = 'none'
            const fallback = event.currentTarget.nextElementSibling as HTMLElement | null
            if (fallback) fallback.style.display = 'flex'
          }}
        />
      ) : null}
      <div
        className={cn(
          'items-center justify-center rounded-full bg-brand font-bold text-white ring-2 ring-surface',
          sizes[size],
          src ? 'hidden' : 'flex',
        )}
      >
        {name.slice(0, 1).toLocaleUpperCase()}
      </div>
      {online !== undefined && (
        <span
          className={cn(
            'absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-[3px] border-surface',
            online ? 'bg-emerald-500' : 'bg-slate-400',
          )}
        />
      )}
    </div>
  )
}
