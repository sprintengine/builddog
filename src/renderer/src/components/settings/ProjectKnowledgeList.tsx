import { useMemo } from 'react'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { EmptyState, GhostButton, MicroChip } from '../ui'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'
import { listOpenProjectKnowledge, type ProjectKnowledgeEntry } from '../../utils/projectKnowledge'
import { useKnowledgeBase } from '../workspace/agentComposer/KnowledgeBaseMenu'
import { KnowledgeBasePicker } from '../workspace/agentComposer/KnowledgeBaseChip'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { knowledgeBaseLocation } from '../../../../shared/knowledge-base'
import { copy } from '../../../../shared/copy'

const words = copy.settings.projectKnowledgeList

type ProjectKnowledgeListProps = {
  /** Resolved project root of the active workspace, marked as "current". */
  activeProjectRoot: string | null
}

/**
 * Settings ▸ Knowledge: each open project's knowledge base on this computer,
 * the same setting a new chat's "+" writes (owner ruling 2026-12-03), so a
 * choice remembered for a project's new chats is never hidden. Change opens
 * the same pages the "+" menu slides to; Remove takes it away.
 */
export function ProjectKnowledgeList({ activeProjectRoot }: ProjectKnowledgeListProps) {
  const workspaces = useWorkspaceStore((s) => s.workspaces)
  const projectKnowledgeRoots = useWorkspaceStore((s) => s.appSettings.projectKnowledgeRoots)
  const projects = useMemo(
    () => listOpenProjectKnowledge(workspaces, projectKnowledgeRoots),
    [workspaces, projectKnowledgeRoots],
  )
  const activeKey = activeProjectRoot ? activeProjectRoot.toLowerCase() : null

  if (projects.length === 0) {
    return <EmptyState density="list" title={words.openAWorkspaceFirst} />
  }

  return (
    <section className="space-y-2">
      <SettingsSectionTitle count={projects.length}>{words.knowledgeBase}</SettingsSectionTitle>
      <p className="text-body leading-5 text-[color:var(--text-muted)]">{words.description}</p>
      <SettingCard as="ul" ariaLabel={words.knowledgeBase}>
        {projects.map((entry) => (
          <ProjectKnowledgeRow key={entry.key} entry={entry} current={activeKey === entry.key} />
        ))}
      </SettingCard>
    </section>
  )
}

function ProjectKnowledgeRow({ entry, current }: { entry: ProjectKnowledgeEntry; current: boolean }) {
  const model = useKnowledgeBase({
    target: { route: WINDOW_STUDIO_ROUTE, name: copy.workspace.agentComposer.knowledgeBaseMenu.thisComputer },
    folder: entry.projectRoot,
  })
  const knowledge = entry.knowledgeBase
  return (
    <li className="flex items-center gap-3 px-4 py-3" data-knowledge-project={entry.projectRoot}>
      <div className="w-[200px] min-w-0 shrink-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-body font-medium text-[color:var(--text-strong)]">{entry.name}</span>
          {current ? <MicroChip>{words.current}</MicroChip> : null}
        </div>
        <div className="truncate font-mono text-meta text-[color:var(--text-subtle)]" title={entry.projectRoot}>
          {entry.projectRoot}
        </div>
      </div>
      <div className="min-w-0 flex-1 truncate text-body">
        {knowledge ? (
          <>
            <span className="font-mono text-[color:var(--text-default)]">{knowledgeBaseLocation(knowledge)}</span>
            <span className="text-[color:var(--text-subtle)]"> · {words.kind[knowledge.kind]}</span>
          </>
        ) : (
          <span className="text-[color:var(--text-subtle)]">{words.notSet}</span>
        )}
      </div>
      {model ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <KnowledgeBasePicker
            model={model}
            placement="bottom-end"
            offerNone={false}
            renderTrigger={({ ref, triggerProps, togglePopover }) => (
              <GhostButton
                ref={(node: HTMLButtonElement | null) => {
                  ref.current = node
                }}
                size="sm"
                onClick={togglePopover}
                aria-label={knowledge ? words.changeFor(entry.name) : words.setFor(entry.name)}
                data-knowledge-change="true"
                {...triggerProps}
              >
                {knowledge ? words.change : words.set}
              </GhostButton>
            )}
          />
          {knowledge ? (
            <GhostButton
              size="sm"
              aria-label={words.removeFor(entry.name)}
              data-knowledge-remove="true"
              onClick={() => void model.set(null)}
            >
              {words.remove}
            </GhostButton>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
