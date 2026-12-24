import React from 'react'

import type { NewProjectResult } from '../../../../../shared/electron-api'
import { SlidingMenuRow, type SlidingMenuPage } from '../../ui'
import { showToast } from '../../../store/toastStore'
import { basename, parentPath } from '../../../utils/paths'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { environmentProjectSources, type ProjectSources } from '../../../studio/projectSources'
import { NewProjectStep, type NewProjectRequest } from '../newWorkspace/NewProjectStep'
import {
  CloneStep,
  GitLinkGlyph,
  NewProjectGlyph,
  useCloneDraft,
  type CloneDraft,
  type ProjectCloneRequest,
  type ProjectCloneResult,
} from './ProjectSourceMenu'
import type { RemoteListing } from './newChatMachines'
import { copy } from '../../../../../shared/copy'

// Import from Git and New project for another machine, as the project menu on
// this computer offers them: the clone and the new folder are made by that
// machine's own server, on its disk, and the chat is then aimed at the folder
// made there. A paired machine that could not clone was one more feature that
// worked here and not there (AGENTS.md, "Every feature works on every machine").

const words = copy.workspace.agentComposer.projectSourceMenu
const toastWords = copy.workspace.agentComposer.projectScopePicker
const SOURCE_GLYPH = 'icon-xs shrink-0 text-[color:var(--text-muted)]'
const PAGE_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'

/** A machine's clone and new project, each handing the folder it made to the host. */
export type MachineProjectSources = {
  sources: ProjectSources
  clone(request: ProjectCloneRequest): Promise<ProjectCloneResult>
  createProject(request: NewProjectRequest): Promise<NewProjectResult>
}

/** Says that a new project was made, and hands its folder to the host. */
export function adoptNewProject(
  made: Extract<NewProjectResult, { ok: true }>,
  adopt: (path: string) => void,
): NewProjectResult {
  const label = basename(made.path) || made.path
  showToast(
    made.warning
      ? { tone: 'warn', title: toastWords.created(label), description: made.warning }
      : {
          tone: 'good',
          title: made.repository ? toastWords.createdAndPublishedIt(label) : toastWords.created(label),
          description: made.repository ? made.repository.htmlUrl : made.path,
        },
  )
  adopt(made.path)
  return made
}

/**
 * Runs clones and new projects on `target` and hands each folder made to
 * `adopt`. The host holds this rather than the menu, because the menu can
 * close while a clone runs, and a clone that finished into a closed menu
 * would be lost.
 */
export function machineProjectSources(
  target: EnvironmentTarget,
  adopt: (path: string) => void,
  sources: ProjectSources = environmentProjectSources(target),
): MachineProjectSources {
  return {
    sources,
    clone: async (request) => {
      const cloned = await sources.clone(request)
      if (!cloned.ok) return cloned
      showToast({
        tone: 'good',
        title: toastWords.cloned(basename(cloned.path) || cloned.path),
        description: cloned.path,
      })
      adopt(cloned.path)
      return cloned
    },
    createProject: async (request) => {
      const made = await sources.createProject(request)
      return made.ok ? adoptNewProject(made, adopt) : made
    },
  }
}

/** The page ids of a machine's Import from Git and New project, under whichever menu shows its folders. */
export function machineSourcePageIds(route: string): { git: string; create: string } {
  return { git: `machine-source:git:${route}`, create: `machine-source:new:${route}` }
}

/**
 * The folder that the machine's projects are kept in: the one that holds the
 * most of them. A clone or a new project lands there unless the person types
 * another. Null when the machine lists none.
 */
export function machineProjectsParent(listing: RemoteListing | null): string | null {
  if (!listing || listing.error !== null) return null
  const counts = new Map<string, number>()
  for (const project of listing.projects) {
    const parent = parentPath(project.folderPath)
    if (parent && parent !== project.folderPath) counts.set(parent, (counts.get(parent) ?? 0) + 1)
  }
  let best: string | null = null
  for (const [parent, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = parent
  return best
}

/** The two rows that slide to a machine's Import from Git and New project. */
export function MachineSourceRows({ route }: { route: string }): React.JSX.Element {
  const ids = machineSourcePageIds(route)
  return (
    <>
      <SlidingMenuRow to={ids.git} icon={<GitLinkGlyph className={SOURCE_GLYPH} />} data-project-source="git">
        {words.importFromGit}
      </SlidingMenuRow>
      <SlidingMenuRow to={ids.create} icon={<NewProjectGlyph className={SOURCE_GLYPH} />} data-project-source="new">
        {words.newProject}
      </SlidingMenuRow>
    </>
  )
}

/**
 * The page for `id` when it is one of the machine's sources, else null. Where
 * the clone lands starts at the folder its projects are in, else the folder
 * that its server keeps for new projects.
 */
export function machineSourcePage(
  id: string,
  route: string,
  model: MachineProjectSources,
  listing: RemoteListing | null,
  onOpenExisting: (path: string) => void,
  close: () => void,
  /** The menu's own Import from Git state, which outlives the page; absent, the page holds its own. */
  draft?: CloneDraft,
): SlidingMenuPage | null {
  const ids = machineSourcePageIds(route)
  if (id === ids.git)
    return {
      title: words.importFromGit,
      icon: <GitLinkGlyph className={PAGE_GLYPH} />,
      content: (
        <WithMachineParent sources={model.sources} listing={listing}>
          {(parent) =>
            draft ? (
              <CloneStep
                draft={draft}
                sources={model.sources}
                defaultParent={parent}
                onClone={model.clone}
                onOpenExisting={onOpenExisting}
                onDone={close}
              />
            ) : (
              <CloneStepOfItsOwn
                sources={model.sources}
                defaultParent={parent}
                onClone={model.clone}
                onOpenExisting={onOpenExisting}
                onDone={close}
              />
            )
          }
        </WithMachineParent>
      ),
    }
  if (id === ids.create)
    return {
      title: words.newProject,
      icon: <NewProjectGlyph className={PAGE_GLYPH} />,
      content: (
        <WithMachineParent sources={model.sources} listing={listing}>
          {(parent) => (
            <NewProjectStep
              sources={model.sources}
              defaultParent={parent}
              onCreate={model.createProject}
              onDone={close}
            />
          )}
        </WithMachineParent>
      ),
    }
  return null
}

/**
 * The form, once the place to put the project is known: at once from the
 * machine's projects, or after its server is asked. The form takes its
 * default when it mounts, so it waits for the answer rather than starting
 * empty and missing it.
 */
function WithMachineParent({
  sources,
  listing,
  children,
}: {
  sources: ProjectSources
  listing: RemoteListing | null
  children: (parent: string | null) => React.ReactNode
}): React.JSX.Element | null {
  const fromProjects = machineProjectsParent(listing)
  const [asked, setAsked] = React.useState<{ parent: string | null } | null>(null)
  React.useEffect(() => {
    if (fromProjects) return undefined
    let active = true
    void sources.defaultParent().then(
      (parent) => {
        if (active) setAsked({ parent })
      },
      () => {
        if (active) setAsked({ parent: null })
      },
    )
    return () => {
      active = false
    }
  }, [fromProjects, sources])
  if (fromProjects) return <>{children(fromProjects)}</>
  if (!asked) return null
  return <>{children(asked.parent)}</>
}

/** The Import from Git page holding its own state, for a menu that holds none for it. */
function CloneStepOfItsOwn(props: Omit<React.ComponentProps<typeof CloneStep>, 'draft'>): React.JSX.Element {
  const draft = useCloneDraft()
  return <CloneStep draft={draft} {...props} />
}
