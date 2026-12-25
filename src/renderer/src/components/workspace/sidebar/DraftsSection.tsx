import { useSyncExternalStore } from 'react'
import { CloseGlyph, IconButton, Tooltip } from '../../ui'
import { NewChatIcon } from '../../AppIcons'
import { listNewChatDrafts, newChatDraftTitle, subscribeNewChatDrafts } from '../agentComposer/newChatDraft'
import { ProjectLine, ShelfFold, type FlatProjectLine } from './rowParts'
import { activeRowClass, RESTING_ROW_CLASS, ROW_BOX_CLASS } from './rowStyle'
import { copy } from '../../../../../shared/copy'

// The sidebar's Drafts: the New chat drafts kept with something in them
// (`newChatDraft.ts`), newest begun first, and nothing when there are none.
// A draft is listed by when it was begun, so typing in one never moves its
// row. It reads the drafts itself, so typing in New chat redraws this section
// and not the sidebar around it.

const DRAFTS_SHELF_ID = 'ws-new-chat-drafts'

export function DraftsSection({
  expanded,
  onToggle,
  projectOf,
  openDraftId,
  onOpen,
  onDelete,
}: {
  expanded: boolean
  onToggle: () => void
  /** The project line a draft's folder is drawn with, as a chat's row draws its own. */
  projectOf: (folderPath: string) => FlatProjectLine
  /** The draft this window's New chat is showing, drawn selected. */
  openDraftId: string | null
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}) {
  const drafts = useSyncExternalStore(subscribeNewChatDrafts, listNewChatDrafts, listNewChatDrafts)
  if (drafts.length === 0) return null
  return (
    <section role="group" className="relative pt-1" aria-label={copy.workspace.sidebar.draftsSection.drafts}>
      <ShelfFold
        id={DRAFTS_SHELF_ID}
        label={copy.workspace.sidebar.draftsSection.drafts}
        rowsLabel={copy.workspace.sidebar.draftsSection.drafts}
        count={drafts.length}
        expanded={expanded}
        flush
        onToggle={onToggle}
      >
        {() =>
          drafts.map((entry) => (
            <DraftRow
              key={entry.id}
              id={entry.id}
              title={newChatDraftTitle(entry.draft)}
              project={
                entry.draft.folderPath
                  ? projectOf(entry.draft.folderPath)
                  : {
                      name: copy.workspace.sidebar.draftsSection.noProject,
                      folderPath: null,
                      color: null,
                      unfiled: false,
                    }
              }
              selected={openDraftId === entry.id}
              onOpen={() => onOpen(entry.id)}
              onDelete={() => onDelete(entry.id)}
            />
          ))
        }
      </ShelfFold>
    </section>
  )
}

/** One kept draft: its project over its first words, as a chat's row shows its project over its title. */
function DraftRow({
  id,
  title,
  project,
  selected,
  onOpen,
  onDelete,
}: {
  id: string
  title: string
  project: FlatProjectLine
  /** Open in this window's New chat. */
  selected: boolean
  onOpen: () => void
  onDelete: () => void
}) {
  return (
    <div
      role="treeitem"
      tabIndex={-1}
      aria-current={selected ? 'true' : undefined}
      aria-label={copy.workspace.sidebar.draftsSection.draftIn(title, project.name)}
      data-new-chat-draft={id}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault()
          onDelete()
        }
      }}
      className={`${ROW_BOX_CLASS} pl-1.5 ${selected ? activeRowClass({}) : RESTING_ROW_CLASS}`}
    >
      <ProjectLine project={project} machine={null}>
        <span className="relative ml-auto flex h-5 shrink-0 items-center justify-end pl-2">
          {/* Revealed on hover and on focus, so the keyboard reaches it too. */}
          <span className="pointer-events-none inline-flex items-center opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
            <Tooltip content={copy.workspace.sidebar.draftsSection.deleteDraft}>
              <IconButton
                tone="quiet"
                aria-label={copy.workspace.sidebar.draftsSection.deleteDraft2(title)}
                data-new-chat-draft-delete={id}
                onClick={(event) => {
                  event.stopPropagation()
                  onDelete()
                }}
              >
                <CloseGlyph className="icon-xs" />
              </IconButton>
            </Tooltip>
          </span>
        </span>
      </ProjectLine>
      <div className="flex min-w-0 items-center gap-1.5">
        <NewChatIcon className="icon-xs shrink-0 text-[color:var(--text-subtle)]" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </div>
    </div>
  )
}
