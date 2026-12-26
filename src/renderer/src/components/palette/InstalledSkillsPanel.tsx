import { revealLabel } from '../../utils/revealLabel'
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { isWslHostId, type ExecutionHostId } from '../../../../shared/execution-host'
import type { InstalledSkill, InstalledSkillsInput, InstalledSkillsResult } from '../../../../shared/installed-skills'
import type { TerminalSessionSnapshot } from '../../../../shared/electron-api'
import type { PaletteAgentTarget } from './paletteOpenRequest'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useActiveRowInView } from '../../hooks/useActiveRowInView'
import { useTerminalSessions } from '../../hooks/useTerminalSessions'
import { bracketedPaste } from '../../utils/terminalDrop'
import { GhostButton, OutlineButton } from '../ui/Buttons'
import { RowButton } from '../ui/RowButton'
import { SkillMark } from '../ui/SkillMark'
import { hostPlatform } from '../../clientCapabilities'
import { listTerminals, writeTerminal } from '../../studio/terminals'
import { agentSkillsApi } from '../../studio/agentSkills'
import { copy as appCopy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { everyWordIn } from '../../../../shared/text-search'
import { EmptyState, LoadingLine, MenuNotice } from '../ui'

// A skill row's mark: the glyph its name picks, the one it wears on every surface.
const SKILL_ROW_MARK_SIZE = 28

/** The listbox the palette's field controls while the Skills tab is showing. */
export const INSTALLED_SKILLS_RESULTS_ID = 'installed-skills-results'
/** Rows a scope shows before its "Show more" row, and how many each press adds. */
export const INSTALLED_SKILLS_PAGE = 10

const SCOPES = ['project', 'global'] as const
type Scope = (typeof SCOPES)[number]
const FIRST_PAGE: Record<Scope, number> = { project: INSTALLED_SKILLS_PAGE, global: INSTALLED_SKILLS_PAGE }
type Entry =
  { kind: 'skill'; id: string; skill: InstalledSkill } | { kind: 'more'; id: string; scope: Scope; remaining: number }

/**
 * The palette owns the one field; the panel owns the list under it. The
 * field's keydown is offered here first, and a key the panel did not use
 * (Backspace at an empty query, Escape) goes on to the palette's own handling.
 */
export type InstalledSkillsPanelHandle = { handleKey: (event: React.KeyboardEvent) => boolean }

type Props = {
  query: string
  fieldRef: React.RefObject<HTMLInputElement | null>
  workspaceRoot: string | null
  workspaceId: string | null
  preferredTarget: PaletteAgentTarget | null
  onBrowse: () => void
  onUsed: (session: TerminalSessionSnapshot) => void
  /** The active row's id, for the field's `aria-activedescendant`. */
  onActiveOptionChange?: (id: string | undefined) => void
}

type CliChoice = { pluginId: string; session?: TerminalSessionSnapshot }

/**
 * Whose skills to list, without asking. The agent the palette was opened for
 * or the focused agent answers it outright, even when its CLI reads no skills
 * (the list then says so). With neither, the agent most recently spoken to
 * whose CLI does read skills — this workspace's first — then the only such CLI
 * installed on this machine, then the one last chosen for a new chat.
 */
export function pickSkillsCli(input: {
  focused: TerminalSessionSnapshot | undefined
  preferredCli: string | undefined
  sessions: readonly TerminalSessionSnapshot[]
  workspaceId: string | null
  supported: readonly string[]
  installed: (pluginId: string) => boolean
  lastSelectedCli: string | undefined
}): CliChoice {
  if (input.preferredCli) return { pluginId: input.preferredCli, session: input.focused }
  if (input.focused?.cli) return { pluginId: input.focused.cli, session: input.focused }
  const recency = (session: TerminalSessionSnapshot) => session.lastInputAt ?? session.startedAt
  const recent = input.sessions
    .filter((session) => session.kind === 'agent' && session.cli && input.supported.includes(session.cli))
    .sort(
      (a, b) =>
        Number(b.workspaceId === input.workspaceId) - Number(a.workspaceId === input.workspaceId) ||
        recency(b) - recency(a),
    )[0]
  if (recent?.cli) return { pluginId: recent.cli }
  const installed = input.supported.filter(input.installed)
  if (installed.length === 1) return { pluginId: installed[0] }
  if (input.lastSelectedCli && installed.includes(input.lastSelectedCli)) return { pluginId: input.lastSelectedCli }
  return { pluginId: '' }
}

export const InstalledSkillsPanel = forwardRef<InstalledSkillsPanelHandle, Props>(function InstalledSkillsPanel(
  { query, fieldRef, workspaceRoot, workspaceId, preferredTarget, onBrowse, onUsed, onActiveOptionChange },
  ref,
) {
  const clis = useWorkspaceStore((state) => state.pluginCatalogEntries)
  const cliAvailability = useWorkspaceStore((state) => state.cliAvailability)
  const workspaceHostId = useWorkspaceStore((state) => terminalHostOf(state.workspaces, workspaceId))
  const lastSelectedCli = useWorkspaceStore((state) => state.appSettings.lastSelectedCli)
  const focusedAgentId = useWorkspaceStore((state) =>
    workspaceId ? state.focusedAgentByWorkspaceId[workspaceId] : undefined,
  )
  const sessions = useTerminalSessions()
  const focused = preferredTarget
    ? sessions.find((session) => session.sessionId === preferredTarget.sessionId)
    : sessions.find(
        (session) =>
          session.workspaceId === workspaceId && session.agentId === focusedAgentId && session.kind === 'agent',
      )
  const supported = useMemo(
    () =>
      clis.filter((cli) => cli.skillIntegration && cli.skillIntegration.support !== 'unsupported').map((cli) => cli.id),
    [clis],
  )
  const choice = pickSkillsCli({
    focused,
    preferredCli: preferredTarget?.cli,
    sessions,
    workspaceId,
    supported,
    installed: (id) => cliAvailability?.[id]?.installed === true,
    lastSelectedCli,
  })
  const pluginId = choice.pluginId
  const cliName = clis.find((cli) => cli.id === pluginId)?.displayName ?? pluginId
  const session = choice.session && choice.session.cli === pluginId ? choice.session : undefined
  const root = session ? session.worktreePath || session.cwd || workspaceRoot : workspaceRoot
  // A CLI run inside WSL keeps its user skills in the Linux home, which main
  // reads only when told. The session says where it runs; without one, the
  // workspace's machine does.
  const hostId = session ? session.hostId : workspaceHostId
  const wsl = session ? session.pathStyle === 'wsl' : hostPlatform() === 'win32' && isWslHostId(workspaceHostId)
  const contextKey = JSON.stringify([root, pluginId, wsl, hostId ?? null])
  const request = (): InstalledSkillsInput => ({
    workspaceRoot: root,
    pluginId,
    ...(wsl ? { pathStyle: 'wsl', ...(isWslHostId(hostId) ? { hostId } : {}) } : {}),
  })

  const [selected, setSelected] = useState(0)
  const [limits, setLimits] = useState(FIRST_PAGE)
  const [detail, setDetail] = useState<InstalledSkill | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [loaded, setLoaded] = useState<{ context: string; result: InstalledSkillsResult } | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const currentContextRef = useRef(contextKey)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  currentContextRef.current = contextKey
  const result = loaded?.context === contextKey ? loaded.result : null

  // A new query is a new list: back to the first row, every scope folded back
  // to its first page.
  useEffect(() => {
    setSelected(0)
    setLimits(FIRST_PAGE)
    setDetail(null)
    setConfirmRemove(false)
  }, [query])

  useEffect(() => {
    setDetail(null)
    setConfirmRemove(false)
    setError(null)
    setSelected(0)
    setLimits(FIRST_PAGE)
    if (!pluginId) return
    let cancelled = false
    setLoaded(null)
    void agentSkillsApi
      .installedSkillsList(request())
      .then((next) => {
        if (!cancelled) setLoaded({ context: contextKey, result: next })
      })
      .catch((failure: unknown) => {
        if (!cancelled)
          setLoaded({
            context: contextKey,
            result: {
              ok: false,
              message: plainReason(appCopy.palette.installedSkillsPanel.couldNotReadInstalledSkills, failure),
            },
          })
      })
    return () => {
      cancelled = true
    }
    // `request` reads exactly the values `contextKey` encodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey, refresh])

  const skills = useMemo(() => {
    return result?.ok
      ? result.skills
          .filter((skill) => everyWordIn([skill.name, skill.description, skill.path, skill.origin], query))
          .sort((a, b) => Number(a.scope === 'global') - Number(b.scope === 'global') || a.name.localeCompare(b.name))
      : []
  }, [result, query])
  // Project first, then Global; each scope shows a page and, when it holds
  // more, a "Show more" row that is an option like any other so the keyboard
  // reaches it.
  const groups = useMemo(
    () =>
      SCOPES.map((scope) => {
        const rows = skills.filter((skill) => skill.scope === scope)
        const entries: Entry[] = rows
          .slice(0, limits[scope])
          .map((skill) => ({ kind: 'skill', id: `installed-skill-${skill.id}`, skill }))
        if (rows.length > limits[scope])
          entries.push({
            kind: 'more',
            id: `installed-skills-more-${scope}`,
            scope,
            remaining: rows.length - limits[scope],
          })
        return { scope, total: rows.length, entries }
      }),
    [skills, limits],
  )
  // Nothing installed in either place is one thing to say, not a line under each heading.
  const noneInstalled = result?.ok === true && result.skills.length === 0 && Boolean(root)
  const entries = useMemo(() => groups.flatMap((group) => group.entries), [groups])
  const activeIndex = Math.min(selected, Math.max(0, entries.length - 1))
  const active = entries[activeIndex]
  const activeId = !detail && result?.ok ? active?.id : undefined

  useEffect(() => {
    onActiveOptionChange?.(activeId)
  }, [activeId, onActiveOptionChange])
  useEffect(() => () => onActiveOptionChange?.(undefined), [onActiveOptionChange])
  const pointedAt = useActiveRowInView(
    activeIndex,
    () => selectedRef.current?.scrollIntoView({ block: 'nearest' }),
    query,
  )
  useEffect(() => {
    if (detail) detailRef.current?.focus()
    else fieldRef.current?.focus()
  }, [detail, fieldRef])

  const showMore = (scope: Scope) =>
    setLimits((current) => ({ ...current, [scope]: current[scope] + INSTALLED_SKILLS_PAGE }))
  // The cursor stays at its index, which after "Show more" is the first row
  // the press revealed.
  const activate = (entry: Entry) => (entry.kind === 'skill' ? setDetail(entry.skill) : showMore(entry.scope))

  useImperativeHandle(ref, () => ({
    handleKey: (event) => {
      if (detail) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setSelected(Math.max(0, Math.min(entries.length - 1, activeIndex + (event.key === 'ArrowDown' ? 1 : -1))))
        return true
      }
      if (event.key === 'Enter' && active) {
        event.preventDefault()
        activate(active)
        return true
      }
      return false
    },
  }))

  const back = () => {
    setDetail(null)
    setConfirmRemove(false)
    setError(null)
    fieldRef.current?.focus()
  }
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      if (currentContextRef.current === contextKey)
        setError(plainReason(appCopy.palette.installedSkillsPanel.theActionFailed, failure))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const useSkill = (skill: InstalledSkill) =>
    run(async () => {
      // Recheck both the installation and the target immediately before paste.
      // Never attach: that would copy a global skill into every project harness.
      const inventory = await agentSkillsApi.installedSkillsList(request())
      if (!inventory.ok) throw new Error(inventory.message)
      if (!inventory.skills.some((entry) => entry.id === skill.id))
        throw new Error(appCopy.palette.installedSkillsPanel.thisInstallationChangedRefreshAnd)
      const live = (await listTerminals()).filter(
        (candidate) =>
          candidate.kind === 'agent' &&
          candidate.processAlive &&
          candidate.workspaceId === workspaceId &&
          candidate.cli === pluginId,
      )
      const target = preferredTarget
        ? live.find((candidate) => candidate.sessionId === preferredTarget.sessionId)
        : (live.find((candidate) => candidate.agentId === focusedAgentId) ?? (live.length === 1 ? live[0] : undefined))
      if (!target) throw new Error(appCopy.palette.installedSkillsPanel.focusARunningAgentUsing)
      if (!mountedRef.current || currentContextRef.current !== contextKey) return
      // The path identifies the selected copy even when names collide across
      // scopes. Plain prompt input works for both native and prompt-shim CLIs.
      // not-copy: a prompt typed into the agent's terminal as its input, which the agent reads rather than a person.
      await writeTerminal(
        target.sessionId,
        bracketedPaste(`Use the skill at ${JSON.stringify(`${skill.path}/SKILL.md`)}. `),
      )
      onUsed(target)
    })
  const removeSkill = (skill: InstalledSkill) =>
    run(async () => {
      const removed = await agentSkillsApi.installedSkillRemove({ ...request(), installationId: skill.id })
      if (!removed.ok) throw new Error(removed.message)
      if (!mountedRef.current || currentContextRef.current !== contextKey) return
      back()
      setRefresh((value) => value + 1)
    })

  return (
    <section
      id="command-palette-panel-skills"
      aria-label={appCopy.palette.installedSkillsPanel.installedSkills}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && detail) {
          event.preventDefault()
          if (!busy) {
            if (confirmRemove) setConfirmRemove(false)
            else back()
          }
        }
      }}
    >
      {error && (
        <p role="alert" className="px-4 py-2 text-meta text-[color:var(--tone-error)]">
          {error}
        </p>
      )}
      {detail ? (
        <div ref={detailRef} tabIndex={-1} className="space-y-2 px-4 py-3 outline-none">
          <GhostButton size="xs" onClick={back} disabled={busy}>
            {appCopy.palette.installedSkillsPanel.backToInstalledSkills}
          </GhostButton>
          <p className="text-heading text-[color:var(--text-strong)]">{detail.name}</p>
          <p className="text-meta text-[color:var(--text-muted)]">{detail.description}</p>
          <p className="text-meta text-[color:var(--text-muted)]">
            {detail.scope === 'project'
              ? appCopy.palette.installedSkillsPanel.project
              : appCopy.palette.installedSkillsPanel.global}{' '}
            · {detail.origin}
            {detail.linked ? ` · ${appCopy.palette.installedSkillsPanel.linkedFolder}` : ''}
          </p>
          <p className="break-all font-mono text-micro text-[color:var(--text-muted)]">{detail.path}</p>
          {detail.removalNote && <p className="text-meta text-[color:var(--text-muted)]">{detail.removalNote}</p>}
          {confirmRemove ? (
            <>
              <p className="text-meta text-[color:var(--text-default)]">
                {appCopy.palette.installedSkillsPanel.moveThisToTrash(detail.linked, detail.scope)}
              </p>

              <div className="flex gap-2">
                <OutlineButton tone="danger" busy={busy} onClick={() => void removeSkill(detail)}>
                  {appCopy.palette.installedSkillsPanel.moveToTrash}
                </OutlineButton>
                <GhostButton disabled={busy} onClick={() => setConfirmRemove(false)}>
                  {appCopy.palette.installedSkillsPanel.cancel}
                </GhostButton>
              </div>
            </>
          ) : (
            <div className="flex gap-2">
              <OutlineButton disabled={busy} onClick={() => void useSkill(detail)}>
                {appCopy.palette.installedSkillsPanel.useInAgent}
              </OutlineButton>
              <GhostButton disabled={busy} onClick={() => void run(() => window.api.showItemInFolder(detail.path))}>
                {revealLabel(hostPlatform())}
              </GhostButton>
              <GhostButton tone="danger" disabled={busy || !detail.removable} onClick={() => setConfirmRemove(true)}>
                {appCopy.palette.installedSkillsPanel.remove}
              </GhostButton>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Which CLI's skills these are is a fact about the list, said in
              the list's quiet ink; it is decided by the agent in focus, not
              by a control. The two ghost verbs trail it, off the rows. */}
          <div className="flex items-center gap-2 px-4 pt-2 text-meta text-[color:var(--text-muted)]">
            <span className="min-w-0 flex-1 truncate">
              {pluginId
                ? appCopy.palette.installedSkillsPanel.cliSkills(cliName, wsl)
                : appCopy.palette.installedSkillsPanel.noAgentInFocus}
            </span>
            <GhostButton size="xs" disabled={busy || !pluginId} onClick={() => setRefresh((value) => value + 1)}>
              {appCopy.palette.installedSkillsPanel.refresh}
            </GhostButton>
            {noneInstalled ? null : (
              <GhostButton size="xs" onClick={onBrowse}>
                {appCopy.palette.installedSkillsPanel.browseSkills}
              </GhostButton>
            )}
          </div>
          <div
            id={INSTALLED_SKILLS_RESULTS_ID}
            role="listbox"
            aria-label={appCopy.palette.installedSkillsPanel.installedSkillsByScope}
            className="max-h-[360px] overflow-y-auto py-1"
          >
            {!pluginId ? (
              <EmptyState
                density="menu"
                className="px-4 py-3"
                title={appCopy.palette.installedSkillsPanel.focusAnAgentToSee}
              />
            ) : !result ? (
              <LoadingLine label={appCopy.palette.installedSkillsPanel.readingInstalledSkills} className="px-4" />
            ) : !result.ok ? (
              <MenuNotice className="px-4 py-3" onRetry={() => setRefresh((count) => count + 1)}>
                {result.message}
              </MenuNotice>
            ) : (
              <>
                {result.diagnostics.map((diagnostic) => (
                  <MenuNotice key={diagnostic} className="px-4">
                    {diagnostic}
                  </MenuNotice>
                ))}
                {noneInstalled ? (
                  <EmptyState
                    density="list"
                    title={appCopy.palette.installedSkillsPanel.noSkillsYet}
                    body={appCopy.palette.installedSkillsPanel.whatASkillIs}
                    action={
                      <OutlineButton size="sm" onClick={onBrowse}>
                        {appCopy.palette.installedSkillsPanel.browseSkills}
                      </OutlineButton>
                    }
                  />
                ) : null}
                {(noneInstalled ? [] : groups).map(({ scope, total, entries: rows }) => (
                  <div
                    key={scope}
                    role="group"
                    aria-label={
                      scope === 'project'
                        ? appCopy.palette.installedSkillsPanel.projectSkills
                        : appCopy.palette.installedSkillsPanel.globalSkills
                    }
                  >
                    <div aria-hidden="true" className="px-4 pb-1 pt-2 text-meta text-[color:var(--text-muted)]">
                      {scope === 'project'
                        ? appCopy.palette.installedSkillsPanel.project
                        : appCopy.palette.installedSkillsPanel.global}
                    </div>
                    {total === 0 && (
                      <p className="px-4 py-2 text-meta text-[color:var(--text-muted)]">
                        {query.trim()
                          ? appCopy.palette.installedSkillsPanel.noMatchingSkills
                          : scope === 'project' && !root
                            ? appCopy.palette.installedSkillsPanel.openAProjectToSee
                            : appCopy.palette.installedSkillsPanel.noSkillsInstalledHere}
                      </p>
                    )}
                    {rows.map((entry) => {
                      const isActive = entry.id === active?.id
                      return (
                        <RowButton
                          key={entry.id}
                          ref={isActive ? selectedRef : undefined}
                          id={entry.id}
                          role="option"
                          aria-selected={isActive}
                          density="bleed"
                          selected={isActive}
                          tabIndex={-1}
                          onMouseMove={() => {
                            if (isActive) return
                            const index = entries.indexOf(entry)
                            pointedAt(index)
                            setSelected(index)
                          }}
                          onClick={() => activate(entry)}
                        >
                          {entry.kind === 'skill' ? (
                            <span className="flex min-w-0 items-center gap-2.5 px-2">
                              <SkillMark
                                name={entry.skill.name}
                                pluginArtwork={entry.skill.pluginArtwork}
                                size={SKILL_ROW_MARK_SIZE}
                              />
                              <span className="block min-w-0">
                                <span className="block truncate text-heading">{entry.skill.name}</span>
                                <span className="block truncate text-micro text-[color:var(--text-muted)]">
                                  {entry.skill.description || entry.skill.origin}
                                </span>
                                <span className="block truncate text-micro text-[color:var(--text-disabled)]">
                                  {entry.skill.path}
                                </span>
                              </span>
                            </span>
                          ) : (
                            <span className="block min-w-0 px-2 text-meta text-[color:var(--text-muted)]">
                              {appCopy.palette.installedSkillsPanel.showMore}
                              <span className="text-[color:var(--text-disabled)]">
                                {' '}
                                · {appCopy.palette.installedSkillsPanel.countMore(entry.remaining)}
                              </span>
                            </span>
                          )}
                        </RowButton>
                      )
                    })}
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}
      {result?.ok && result.skills.length > 0 ? (
        <p className="px-4 py-2 text-micro text-[color:var(--text-muted)]">
          {appCopy.palette.installedSkillsPanel.runningAgentsMayNeedARestart}
        </p>
      ) : null}
    </section>
  )
})

/** Where this computer runs a chat's terminals: the skills its CLI reads are there. */
function terminalHostOf(
  workspaces: ReadonlyArray<{ id: string; hostId?: ExecutionHostId | null }>,
  workspaceId: string | null | undefined,
): ExecutionHostId | undefined {
  const record = workspaceId ? workspaces.find((workspace) => workspace.id === workspaceId) : undefined
  return record?.hostId ?? undefined // chat-locality-allow: the skills its CLI reads where its terminals run
}
