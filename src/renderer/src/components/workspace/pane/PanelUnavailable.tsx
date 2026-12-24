import { copy } from '../../../../../shared/copy'

const words = copy.workspace.workspaceLayout

/**
 * What a tab shows when its panel cannot: its module is switched off, or the
 * tab is left over from one that is gone. Labelled, never a blank surface.
 * `className` is the ground of what stands around it.
 */
export function PanelUnavailable({ className }: { className: string }): React.JSX.Element {
  return (
    <div
      role="note"
      aria-label={words.panelUnavailable}
      className={`flex h-full flex-col items-center justify-center gap-1 px-6 text-center ${className}`}
    >
      <p className="text-meta font-medium text-[color:var(--text-strong)]">{words.panelUnavailable}</p>
      <p className="max-w-xs text-micro leading-5 text-[color:var(--text-muted)]">{words.itsFeatureMayBeOff}</p>
    </div>
  )
}
