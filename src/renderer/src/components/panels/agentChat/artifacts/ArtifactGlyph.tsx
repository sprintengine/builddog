import type { StudioArtifactFormat } from '../../../../../../../packages/studio-protocol/src/public'
import { SkillWordGlyphDrawing } from '../../../ui/SkillMark'
import { MockupGlyph } from '../../../ui/CommonGlyphs'
import { WorkflowGlyph } from '../../../ui/ComposerGlyphs'

/** An artifact's mark, by what it is: a page, a document, a diagram or a picture. */
export function ArtifactGlyph({ format, className }: { format: StudioArtifactFormat | null; className?: string }) {
  if (format === 'document' || format === 'picture')
    return <SkillWordGlyphDrawing id={format === 'document' ? 'page' : 'picture'} className={className} />
  return format === 'diagram' ? <WorkflowGlyph className={className} /> : <MockupGlyph className={className} />
}
