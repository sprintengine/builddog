import { IconButton } from '../../ui/Buttons'

/**
 * The cross that takes a staged picture off the message, hung over the
 * picture's top right corner. The kit widens a control this small to a 24px
 * target around its middle, which inside a 48px thumbnail reached the centre of
 * the picture: a click there, meant to open it, removed it. Over the corner the
 * target covers a corner and the rest of the picture opens.
 */
export function ComposerRemoveBadge({ label, onRemove }: { label: string; onRemove: () => void }): React.JSX.Element {
  return (
    <span className="absolute -right-1.5 -top-1.5">
      <IconButton
        size="3xs"
        shape="circle"
        aria-label={label}
        onClick={onRemove}
        className="bg-[color:var(--bg-surface-raised)]"
      >
        <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </IconButton>
    </span>
  )
}
