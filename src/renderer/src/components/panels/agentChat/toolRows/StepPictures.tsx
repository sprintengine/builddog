import { presentToolItem } from '../../../../../../shared/conversation/presentation'
import { copy as appCopy } from '../../../../../../shared/copy'
import type { TranscriptToolEntry } from '../conversationProjection'
import { attachedFileName } from '../../../../utils/attachedFiles'
import { systemViewer, ViewablePicture } from '../pictureViewer'
import { useToolImage } from '../useLocalImage'
import { previewsAsImage, stepWentWrong, toolPresentationInput } from './ToolRow'

export type StepPicture = { toolUseId: string; path: string; image?: number }

/** The pictures that a run's steps read or returned, in their order. One that Codex made shows under its own step. */
export function picturesOfSteps(tools: readonly TranscriptToolEntry[]): StepPicture[] {
  return tools.flatMap((tool): StepPicture[] => {
    if (tool.outputStatus === 'declined' || tool.outputStatus === 'stopped' || stepWentWrong(tool)) return []
    if (tool.images?.length) return tool.images.map((path, image) => ({ toolUseId: tool.id, path, image }))
    const input = tool.input
    if (!input || typeof input !== 'object' || Array.isArray(input)) return []
    const path = input.path ?? input.file_path
    if (typeof path !== 'string' || !previewsAsImage(path)) return []
    return presentToolItem(toolPresentationInput(tool)).icon === 'file_read' ? [{ toolUseId: tool.id, path }] : []
  })
}

// Each is read whole, and may come from another machine.
const SHOWN = 4

/**
 * What the agent looked at, small, under its run of steps, so that it is seen
 * without opening a step. A picture that is gone, or that its machine does not
 * hand over, draws nothing: its step says why.
 */
export function StepPictures({ pictures }: { pictures: StepPicture[] }) {
  return (
    <div data-step-pictures="" className="mb-1.5 ml-6 mt-1 flex flex-wrap items-center gap-1.5">
      {pictures.slice(0, SHOWN).map((picture) => (
        <Thumbnail key={`${picture.toolUseId}:${picture.image ?? ''}`} {...picture} />
      ))}
      {pictures.length > SHOWN ? (
        <span className="text-meta text-[color:var(--text-subtle)]">+{pictures.length - SHOWN}</span>
      ) : null}
    </div>
  )
}

function Thumbnail({ toolUseId, path, image }: StepPicture) {
  const { resolved, src, failed } = useToolImage(toolUseId, path, image)
  if (!resolved || failed) return null
  if (!src) return <span className="h-14 w-20 rounded-sm bg-[color:var(--bg-hover)]" />
  const name = attachedFileName(path)
  return (
    <ViewablePicture
      src={src}
      name={name}
      label={appCopy.panels.agentChat.toolRows.toolRow.open(name)}
      elsewhere={systemViewer(src, name)}
      imageClassName="block h-14 max-w-32 object-cover"
    />
  )
}
