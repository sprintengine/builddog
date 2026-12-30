import { memo, useEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { projectDeleteWords, projectIsWorking } from '../../../../shared/project-state'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { projectsApi } from '../../studio/projects'
import { showToast } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useStableCallback } from '../../hooks/useStableCallback'
import { isEditableTarget } from '../../utils/keyboard'
import {
  ComposerPlusGlyph,
  ContextMenu,
  IconButton,
  MenuDivider,
  MenuItem,
  Tooltip,
  TruncatedText,
  useConfirmDialog,
  WorkingMark,
} from '../ui'
import { AttentionPulse, MachineRowGlyph, RemoteLastKnownMark, RenameField } from '../workspace/sidebar/rowParts'
import { activeRowClass, attentionRowClass, RESTING_ROW_CLASS, ROW_BOX_CLASS } from '../workspace/sidebar/rowStyle'
import { ProjectTile } from './ProjectTile'
import { projectStateWords, projectWantsYou, targetOfProject, type WindowProject } from './projectsModel'

const words = copy.projects

/** The tile beside a row's two lines. */
const ROW_TILE = 34

/** A heading of the sidebar's list: a name over what follows, with a control at its end. */
export function SidebarHeading({ children, action }: { children: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="mx-1.5 mt-1 flex min-h-control-sm items-center gap-1 pl-2.5 pr-1.5 text-meta text-[color:var(--text-subtle)]">
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {action}
    </div>
  )
}

/**
 * The person's projects, above their chats: one row for each, whichever
 * machine keeps it. A project's chat is behind its row and in no list of
 * chats, so the row says what a chat's row would: that it wants an answer,
 * how many threads are at work, or that it is done.
 *
 * Renaming and deleting are asked here, of the machine that keeps the project.
 * The list says what came of it, as it does for a change made anywhere else.
 */
export function ProjectsSection({
  projects,
  current,
  now,
  onOpen,
  onNew,
  onEdit,
}: {
  projects: readonly WindowProject[]
  /** The project on screen, by its key. */
  current: string | null
  now: number
  onOpen: (project: WindowProject) => void
  onNew: () => void
  /** Change its glyph, colour or repository. */
  onEdit: (project: WindowProject) => void
}): JSX.Element {
  const [menu, setMenu] = useState<{ x: number; y: number; project: WindowProject } | null>(null)
  const [renaming, setRenaming] = useState<{ key: string; value: string } | null>(null)
  // By their keys: one with threads on a machine that is away takes some seconds to go.
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(new Set())
  // The field's blur comes after Enter and Escape have already settled the name.
  const typing = useRef(false)
  const dialog = useConfirmDialog()
  const startRename = (project: WindowProject): void => {
    if (project.lastKnown) return
    typing.current = true
    setRenaming({ key: project.key, value: project.name })
  }

  // F2 renames the project that the person is in, as it does an open chat.
  const renameFromKey = useStableCallback((event: KeyboardEvent) => {
    if (event.key !== 'F2' || renaming || isEditableTarget(event.target)) return
    const project = projects.find((each) => each.key === current)
    if (!project || project.lastKnown) return
    event.preventDefault()
    startRename(project)
  })
  useEffect(() => {
    window.addEventListener('keydown', renameFromKey)
    return () => window.removeEventListener('keydown', renameFromKey)
  }, [renameFromKey])

  const rename = async (project: WindowProject, name: string): Promise<void> => {
    if (!name || name === project.name) return
    try {
      await projectsApi.update(targetOfProject(project), project.id, { name })
    } catch (error) {
      showToast({ tone: 'error', title: words.couldNotRename(project.name), description: errorMessage(error) })
    }
  }
  const remove = async (project: WindowProject): Promise<void> => {
    const sure = await dialog.confirm({
      title: words.deleteTitle(project.name),
      body: projectDeleteWords(project),
      confirmLabel: words.deleteConfirm,
      tone: 'danger',
    })
    if (!sure) return
    setDeleting((now) => new Set(now).add(project.key))
    try {
      await projectsApi.remove(targetOfProject(project), project.id)
      // This computer's own chat goes with its record. Another machine's has none here, so its view is closed.
      if (project.chatId && project.route !== WINDOW_STUDIO_ROUTE)
        useWorkspaceStore.getState().closeChatAtAddress({
          chatId: project.chatId,
          route: project.route,
          environmentId: project.environmentId,
        })
    } catch (error) {
      showToast({ tone: 'error', title: words.couldNotDelete(project.name), description: errorMessage(error) })
    } finally {
      setDeleting((now) => new Set([...now].filter((key) => key !== project.key)))
    }
  }
  const choose = (act: (project: WindowProject) => void) => () => {
    const project = menu?.project
    setMenu(null)
    if (project) act(project)
  }

  return (
    <section aria-label={words.projects} data-projects-section>
      <SidebarHeading
        action={
          <Tooltip content={words.newProject} placement="right">
            <IconButton tone="quiet" aria-label={words.newProject} onClick={onNew}>
              <ComposerPlusGlyph className="icon-sm" />
            </IconButton>
          </Tooltip>
        }
      >
        {words.projects}
      </SidebarHeading>
      {/* A tree of its own, because a tree may hold only rows and the button above is none. The arrow keys go from one tree to the other. */}
      {projects.length > 0 ? (
        <div role="tree" aria-label={words.projects}>
          {projects.map((project) => (
            <ProjectRow
              key={project.key}
              project={project}
              selected={project.key === current}
              deleting={deleting.has(project.key)}
              now={now}
              typed={renaming?.key === project.key ? renaming.value : null}
              onOpen={onOpen}
              onMenu={(x, y) => setMenu({ x, y, project })}
              onRename={() => startRename(project)}
              onType={(value) => setRenaming({ key: project.key, value })}
              onTyped={(name) => {
                if (!typing.current) return
                typing.current = false
                setRenaming(null)
                if (name !== null) void rename(project, name.trim())
              }}
            />
          ))}
        </div>
      ) : null}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={words.actionsFor(menu.project.name)}
          onClose={() => setMenu(null)}
          surfaceClassName="min-w-[200px]"
        >
          <MenuItem disabled={menu.project.lastKnown !== null} onClick={choose(startRename)}>
            {words.rename}
          </MenuItem>
          <MenuItem disabled={menu.project.lastKnown !== null} onClick={choose(onEdit)}>
            {words.edit}
          </MenuItem>
          <MenuDivider />
          <MenuItem
            variant="danger"
            disabled={menu.project.lastKnown !== null}
            onClick={choose((project) => void remove(project))}
          >
            {words.delete}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </section>
  )
}

const ProjectRow = memo(
  function ProjectRow({
    project,
    selected,
    deleting,
    now,
    typed,
    onOpen,
    onMenu,
    onRename,
    onType,
    onTyped,
  }: {
    project: WindowProject
    selected: boolean
    /** The person deleted it, and it has not gone yet. */
    deleting: boolean
    now: number
    /** What is typed for its new name; null while it is not being renamed. */
    typed: string | null
    onOpen: (project: WindowProject) => void
    onMenu: (x: number, y: number) => void
    onRename: () => void
    onType: (value: string) => void
    /** Done typing: the name, or null when it was given up. */
    onTyped: (name: string | null) => void
  }): JSX.Element {
    const field = useRef<HTMLInputElement | null>(null)
    const wantsYou = projectWantsYou(project)
    const working = projectIsWorking(project.work, project.lastKnown !== null)
    return (
      <div
        role="treeitem"
        // The tree puts one row in the tab order (`WorkspaceSidebar`).
        tabIndex={-1}
        aria-current={selected ? 'true' : undefined}
        data-row-key={`project-${project.key}`}
        data-project-row={project.id}
        data-project-state={project.work.state}
        onClick={() => {
          if (typed === null) onOpen(project)
        }}
        onDoubleClick={onRename}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.clientX, event.clientY)
        }}
        className={`${ROW_BOX_CLASS} pl-1.5 ${
          wantsYou ? attentionRowClass(selected) : selected ? activeRowClass({}) : RESTING_ROW_CLASS
        }`}
      >
        <AttentionPulse active={wantsYou} resetKey={project.key} />
        <div className="flex min-w-0 items-center gap-2.5 py-0.5">
          <ProjectTile glyph={project.glyph} hue={project.hue} size={ROW_TILE} />
          <div className="flex min-w-0 flex-1 flex-col">
            {typed !== null ? (
              <RenameField
                name={project.name}
                value={typed}
                inputRef={field}
                handlers={{
                  typeRename: onType,
                  commitRename: () => onTyped(typed),
                  cancelRename: () => onTyped(null),
                }}
              />
            ) : (
              <TruncatedText as="span" text={project.name} marquee className="font-semibold" />
            )}
            <span className="flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
              <MachineRowGlyph machine={{ ref: project.machine, name: project.machineName }} />
              <span className="min-w-0 truncate">{deleting ? words.deleting : projectStateWords(project)}</span>
              {working ? <WorkingMark label={words.agentsWorking} /> : null}
              {project.lastKnown ? (
                <span className="ml-auto">
                  <RemoteLastKnownMark
                    lastKnown={project.lastKnown}
                    machineName={project.machineName}
                    machine={project.machine}
                    now={now}
                  />
                </span>
              ) : null}
            </span>
          </div>
        </div>
      </div>
    )
  },
  // The handlers are made again on every draw of the section, and each reads nothing but the row's own project.
  (before, after) =>
    before.project === after.project &&
    before.selected === after.selected &&
    before.deleting === after.deleting &&
    before.typed === after.typed &&
    (after.project.lastKnown === null || before.now === after.now),
)
