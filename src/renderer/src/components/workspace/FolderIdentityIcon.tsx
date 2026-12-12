import { isProjectlessChatsRoot } from '../../../../shared/projectless-chats'
import { FolderTypeIcon, NoProjectGlyph } from '../AppIcons'
import { useProjectIcon } from '../../hooks/useProjectIcon'
import { ProjectMonogram } from './ProjectMonogram'
import type { ProjectColor } from '../../utils/projectColor'
import type { ProjectEnvironment } from '../../studio/projectIcons'

// A project's identity in an icon slot, on its folder header and on the rows
// that name their project themselves: the icon the person chose for
// the project when there is one, else the project's own logo when the
// repo at that path has one (at its top level, or as a macOS app icon where
// such a repo keeps it), and the folder glyph when it does not (re-sited by the
// owner on 2026-09-02).
//
// This exists so the logo lookup lives in ONE place. `FolderTypeIcon` stays a
// leaf that takes a `logoSrc` string and knows nothing about detection, and the
// sidebar — which renders its folder headers inside a `.map()`, where a hook
// would be illegal — gets a component it can use there. It replaces
// `WorkspaceIdentityIcon`: the logo used to hang off every workspace row, which
// repeated one project's mark once per chat under that project's own header.
// In the project tree it hangs off the header alone. Where no header names the
// project (All chats, By date, By connection, By status) each row carries it,
// as the project line's own mark (owner request 2026-12-12).
//
// The project's colour (one-colour-per-project, 2026-09-09) rides the same
// slot, and the logo still wins: a detected logo already answers "which project
// is this", so a hue behind it would be a second answer to one question. The
// colour is what the glyph falls back to, not a mark of its own — which is why
// both props go straight through to `FolderTypeIcon` rather than being resolved
// here.
export function FolderIdentityIcon({
  folderPath,
  environment = null,
  className,
  color,
  unfiled,
  projectless: projectlessHeader,
}: {
  folderPath: string | null | undefined
  /** The machine the folder is on; null for this computer. */
  environment?: ProjectEnvironment | null
  className?: string
  /** The project's hue, or null for a project with no colour. */
  color?: ProjectColor | null
  /** No folder is not a project: the dashed grey outline, never a hue. */
  unfiled?: boolean
  /** The "No project" header of chats on other machines, which has no folder here. */
  projectless?: boolean
}) {
  // The "No project" root is not a project: no logo to look for, no hue, its
  // own mark wherever a project's folder would be.
  const projectless = projectlessHeader || isProjectlessChatsRoot(folderPath)
  // A chosen icon wins over the detected logo, which wins over the glyph
  // (hooks/useProjectIcon).
  const icon = useProjectIcon(projectless ? null : folderPath, environment)
  if (projectless) return <NoProjectGlyph className={className} />
  if (icon?.kind === 'monogram') return <ProjectMonogram className={className} text={icon.text} hue={icon.hue} />
  return (
    <FolderTypeIcon
      className={className}
      logoSrc={icon?.kind === 'image' ? icon.src : null}
      color={color}
      unfiled={unfiled}
    />
  )
}
