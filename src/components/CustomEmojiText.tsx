import { Fragment, useMemo } from 'react'
import { splitCustomEmojiText } from '../lib/customEmojis'

interface Props {
  text: string
  size?: 'inline' | 'large'
  className?: string
}

/** Mesaj metnindeki özel emoji belirteçlerini animasyonlu görsellere dönüştürür. */
export function CustomEmojiText({ text, size = 'inline', className }: Props) {
  const parts = useMemo(() => splitCustomEmojiText(text), [text])
  const imageClass = size === 'large'
    ? 'mx-0.5 inline-block h-12 w-12 object-contain align-middle'
    : 'mx-0.5 inline-block h-7 w-7 object-contain align-[-0.35rem]'

  return (
    <span className={className}>
      {parts.map((part, index) => (
        part.type === 'emoji' ? (
          <img
            key={`emoji-${part.emoji.packId}-${part.emoji.id}-${index}`}
            src={part.emoji.src}
            alt={part.emoji.token}
            title={`${part.emoji.name} · ${part.emoji.packLabel}`}
            className={imageClass}
            draggable={false}
            loading="lazy"
          />
        ) : (
          <Fragment key={`text-${index}`}>{part.value}</Fragment>
        )
      ))}
    </span>
  )
}
