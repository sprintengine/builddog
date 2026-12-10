import { CardButton } from '../../ui'
import type { ExtensionIdea } from './extensionIdeas'

// The tiles under New chat's box in extension mode: an idea that fills the box.

export function ExtensionIdeaCard({ idea, onPick }: { idea: ExtensionIdea; onPick: () => void }) {
  return (
    // A tile in the composer's companion radius, so the tiles read as one set
    // with the box above them. The surface an idea adds leads, because the
    // cards together are a map of what an extension can be.
    <CardButton
      variant="bordered"
      onClick={onPick}
      className="rounded-[var(--sem-radius-composer-companion)] px-3 py-2.5"
    >
      <span className="text-micro text-[color:var(--text-subtle)]">{idea.surface}</span>
      <div className="mt-0.5 text-body font-medium text-[color:var(--text-strong)]">{idea.title}</div>
      <p className="mt-0.5 text-meta leading-5 text-[color:var(--text-muted)]">{idea.description}</p>
    </CardButton>
  )
}
