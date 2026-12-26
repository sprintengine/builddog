// One plugin, opened: a catalogue of the skills and MCP servers it ships.
//
// Install in the footer brings in everything that the plugin has, beside a line
// that counts it. A marketplace plugin can ship a hundred skills, and each one
// is copied for every agent CLI, so a plugin with many is asked about first,
// and each skill and server keeps an Install of its own. Remove on the plugin
// takes back everything this install wrote.

import React, { useMemo, useState, type JSX } from 'react'

import type { InstalledPluginRecord } from '../../../../../../../shared/electron-api'
import {
  SOURCE_SHAPE_LABEL,
  describeUnreadPlugin,
  skillDirName,
  type ScannedMcpServer,
  type ScannedPlugin,
  type ScannedSkill,
  type SkillHarness,
  type SkillSource,
  type SourceShape,
  skillRepoLabel,
} from '../../../../../../../shared/skills'
import {
  DefinitionList,
  GhostButton,
  InboxSearchInput,
  InlineNotice,
  OutlineButton,
  PrimaryButton,
  LoadingLine,
  RetryButton,
  ScrollArea,
  Section,
} from '../../../../ui'
import { Modal, ModalFooter, ModalHeader } from '../../../../ui/Modal'
import { ExtensionIcon } from '../../../../ui/ExtensionIcon'
import { confirmAction } from '../../../../actions/confirmAction'
import { extensionIconProps, pluginArtwork } from '../catalogue/pluginArtwork'
import { PressedFailure, type SourceReport } from '../catalogue/SourceCatalogue'
import {
  describeInstallPlan,
  describePluginFilesPlan,
  pluginComponentMatchesQuery,
  pluginExternalUrl,
  type PluginInstallAvailability,
  type PluginInstallState,
} from './pluginsSurfaceModel'
import { shortCommit } from '../skills/skillsSurfaceModel'
import { UseSkillInAgentAction } from '../UseSkillInAgentAction'
import { copy } from '../../../../../../../shared/copy'
import { isGithubDotComPage } from '../../../../../../../shared/skill-repo'

const words = copy.workspace.globalSurface.extensions.plugins.pluginDetailPane

export type PluginDetailPaneProps = {
  source: SkillSource
  shape: SourceShape
  plugin: ScannedPlugin
  /** Set while a linked plugin's own repository is being read. */
  reading: boolean
  readError: string | null
  onRetryRead: () => void
  harnesses: readonly SkillHarness[]
  /** The workspace its skills would be used in. Null when no folder is open. */
  workspaceRoot?: string | null
  install: PluginInstallState
  availability: PluginInstallAvailability
  /** Skill directory names this workspace already holds. */
  installedDirNames: ReadonlySet<string>
  /** MCP server ids configured on this machine. */
  installedMcpIds: ReadonlySet<string>
  /** The item currently installing or removing; null when the pane is idle. */
  busyItem: string | null
  onInstallSkill: (skillId: string) => void
  onRemoveSkill: (skillId: string) => void
  onInstallMcp: (serverId: string) => void
  onRemoveMcp: (serverId: string) => void
  /** Installs what of the plugin is not here yet, by one button. */
  onInstall: (selection: { skillIds: string[]; mcpServerIds: string[] }) => void
  /** What the last install or removal in this pane did, and which control it was. */
  report: SourceReport | null
  onUpdateInstalled: () => void
  onUninstall: (record: InstalledPluginRecord) => void
  onClose: () => void
}

/** The header's icon slot, in one place: the artwork ladder asks for its size. */
const HEADER_ICON_SIZE = 40

const SKILLS_FILTER_LIST_ID = 'plugin-detail-skills'

/** More skills than this and Install asks first: each one is read by every agent in every chat here. */
const MANY_SKILLS = 10

/** What a control of a plugin's dialog starts its action with, so that one plugin's failure is never another's. */
export const pressedIn = (pluginId: string, control: string): string => `${pluginId}\u0000${control}`

export function PluginDetailPane(props: PluginDetailPaneProps): JSX.Element {
  const { plugin } = props
  const titleId = 'plugin-detail-title'
  const external = pluginExternalUrl(plugin, props.source)
  const hooks = plugin.components.hooks
  const plan = describeInstallPlan({ plugin, harnesses: props.harnesses })
  const filesPlan = describePluginFilesPlan(plugin)
  const origin = plugin.origin
  const commit = commitLine(plugin, props.source)
  const installed = props.install.kind !== 'not-installed'
  const busy = props.busyItem !== null
  const busyWith = (control: string) => props.busyItem === pressedIn(plugin.id, control)
  const [query, setQuery] = useState('')
  const skills = plugin.components.skills
  const servers = plugin.components.mcpServers
  const visibleSkills = useMemo(
    () => skills.filter((skill) => pluginComponentMatchesQuery(skill.name, skill.description, query)),
    [query, skills],
  )
  const visibleServers = useMemo(
    () => servers.filter((server) => pluginComponentMatchesQuery(server.name, server.description, query)),
    [query, servers],
  )
  const alsoShips =
    plugin.components.missingSkills.length +
      plugin.components.commands.length +
      plugin.components.agents.length +
      plugin.components.lspServers.length +
      hooks.length >
    0
  const failureOf = (pressed: string): React.ReactNode => (
    <PressedFailure
      report={props.report}
      sourceId={props.source.id}
      pressed={pressedIn(plugin.id, pressed)}
      className="px-0"
    />
  )
  const showFilter = skills.length + servers.length > 8
  // What Install would bring in: whatever of the plugin is not here yet.
  const missing = {
    skillIds: skills.filter((skill) => !props.installedDirNames.has(skillDirName(skill.id))).map((skill) => skill.id),
    mcpServerIds: servers.filter((server) => !props.installedMcpIds.has(server.id)).map((server) => server.id),
  }
  const holds = skills.length + servers.length > 0
  const complete = holds && missing.skillIds.length + missing.mcpServerIds.length === 0
  const install = async (): Promise<void> => {
    if (missing.skillIds.length > MANY_SKILLS) {
      const sure = await confirmAction({
        title: words.installManyTitle(plugin.name, missing.skillIds.length),
        body: words.installManyBody,
        confirmLabel: words.installPlugin,
        pendingLabel: words.installing,
        tone: 'default',
        failed: words.couldNotInstall(plugin.name),
        act: () => Promise.resolve(),
      })
      if (!sure) return
    }
    props.onInstall(missing)
  }
  // Who published it and what version, in one line under the name. The About
  // list below carries the rest — where it comes from and at what commit.
  const subtitle = [plugin.author, plugin.version ? `v${plugin.version}` : '', plugin.category]
    .filter(Boolean)
    .join(' · ')

  return (
    <Modal open onClose={props.onClose} labelledBy={titleId} size="wide" layout="panel">
      <ModalHeader
        title={plugin.name}
        subtitle={subtitle || undefined}
        titleId={titleId}
        onClose={props.onClose}
        leading={
          <ExtensionIcon
            name={plugin.name}
            size={HEADER_ICON_SIZE}
            {...extensionIconProps(pluginArtwork(plugin, props.source, HEADER_ICON_SIZE))}
          />
        }
      />
      <ScrollArea className="mt-4 flex-1 px-3 pb-3">
        {plugin.description ? (
          <p className="px-3 pt-4 text-body leading-relaxed text-[color:var(--text-default)]">{plugin.description}</p>
        ) : null}

        {props.reading ? (
          <div className="px-3 pt-3">
            <LoadingLine
              place="bare"
              label={origin.kind === 'linked' ? words.reading(origin.repo || origin.url) : words.reading2}
            />
          </div>
        ) : null}
        {props.readError ? (
          <div className="px-3 pt-3">
            <InlineNotice
              tone="error"
              title={words.couldnTRead(plugin.name)}
              hint={words.itsComponentsCanTBe}
              detail={props.readError}
              action={<RetryButton onClick={props.onRetryRead} />}
            />
          </div>
        ) : null}

        <Section level={4} title={words.about}>
          <DefinitionList
            items={[
              {
                term: words.source,
                description: describeOrigin(plugin, props.source, props.shape),
              },
              ...(commit.sha
                ? [{ term: commit.term, description: <span className="font-mono">{commit.sha}</span> }]
                : []),
            ]}
          />
        </Section>

        {plugin.componentsKnown && showFilter ? (
          <div className="px-3 pt-3">
            <InboxSearchInput
              value={query}
              onChange={setQuery}
              ariaLabel={words.filter(plugin.name)}
              placeholder={words.filterSkillsAndServers}
              controlsId={SKILLS_FILTER_LIST_ID}
            />
          </div>
        ) : null}

        {plugin.componentsKnown ? (
          <div id={SKILLS_FILTER_LIST_ID}>
            {skills.length > 0 ? (
              <Section level={4} title={words.skills} count={skills.length}>
                {visibleSkills.length === 0 ? (
                  <p className="text-meta text-[color:var(--text-subtle)]">{words.noSkillsMatch}</p>
                ) : (
                  <ul role="list" className="flex flex-col gap-1.5">
                    {visibleSkills.map((skill) => (
                      <SkillItemRow
                        key={skill.id}
                        skill={skill}
                        installed={props.installedDirNames.has(skillDirName(skill.id))}
                        availability={props.availability}
                        workspaceRoot={props.workspaceRoot ?? null}
                        busy={busy}
                        busyThis={busyWith(`skill:${skill.id}`)}
                        onInstall={() => props.onInstallSkill(skill.id)}
                        onRemove={() => props.onRemoveSkill(skill.id)}
                        failure={failureOf(`skill:${skill.id}`)}
                      />
                    ))}
                  </ul>
                )}
              </Section>
            ) : null}

            {servers.length > 0 ? (
              <Section level={4} title={words.mCPServers} count={servers.length}>
                {visibleServers.length === 0 ? (
                  <p className="text-meta text-[color:var(--text-subtle)]">{words.noServersMatch}</p>
                ) : (
                  <ul role="list" className="flex flex-col gap-1.5">
                    {visibleServers.map((server) => (
                      <McpItemRow
                        key={server.id}
                        server={server}
                        installed={props.installedMcpIds.has(server.id)}
                        availability={props.availability}
                        busy={busy}
                        busyThis={busyWith(`mcp:${server.id}`)}
                        onInstall={() => props.onInstallMcp(server.id)}
                        onRemove={() => props.onRemoveMcp(server.id)}
                        failure={failureOf(`mcp:${server.id}`)}
                      />
                    ))}
                  </ul>
                )}
              </Section>
            ) : null}

            {/* Only what the plugin has: four rows that each said "None" told nobody anything. */}
            {alsoShips ? (
              <Section level={4} title={words.alsoShips}>
                <dl className="flex flex-col gap-2 text-meta">
                  <ComponentRow label={words.listedNotFound} values={plugin.components.missingSkills} muted />
                  <ComponentRow
                    label={words.commands}
                    values={plugin.components.commands.map((name) => `/${name}`)}
                    mono
                  />
                  <ComponentRow label={words.agents} values={plugin.components.agents} />
                  <ComponentRow
                    label={words.lSPServers}
                    values={plugin.components.lspServers.map((server) =>
                      [
                        server.id,
                        `${server.command} ${server.args.join(' ')}`.trim(),
                        Object.keys(server.extensionToLanguage).join(' '),
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    )}
                    mono
                  />
                  <ComponentRow
                    label={words.hooks}
                    values={hooks.map(
                      (hook) => `${hook.event}${hook.matcher ? ` on ${hook.matcher}` : ''}: ${hook.command}`,
                    )}
                    mono
                  />
                </dl>
              </Section>
            ) : null}
          </div>
        ) : (
          <Section level={4} title={words.components}>
            <p className="text-meta text-[color:var(--text-muted)]">
              {props.reading ? words.reading2 : describeUnreadPlugin(plugin)}
            </p>
          </Section>
        )}

        {props.harnesses.length > 0 ? (
          <Section level={4} title={words.whatInstallsWhere}>
            <dl className="flex flex-col gap-2 text-meta">
              {filesPlan ? (
                <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-3">
                  <dt className="font-medium text-[color:var(--text-strong)]">{words.pluginFiles}</dt>
                  <dd className="break-words leading-relaxed text-[color:var(--text-muted)]">{filesPlan}</dd>
                </div>
              ) : null}
              {plan.map((line) => (
                <div key={line.harness} className="grid grid-cols-[112px_minmax(0,1fr)] gap-3">
                  <dt className="font-medium text-[color:var(--text-strong)]">{line.label}</dt>
                  <dd className="break-words leading-relaxed text-[color:var(--text-muted)]">{line.line}</dd>
                </div>
              ))}
            </dl>
          </Section>
        ) : null}

        {plugin.componentsKnown && hooks.length > 0 ? (
          <div className="px-3 pb-3">
            <InlineNotice
              tone="warn"
              title={words.declares(hooks.length === 1 ? words.aHookCommand : words.hookCommands(hooks.length))}
              hint={words.hooksRunOnYourMachine}
            />
          </div>
        ) : null}

        {props.install.kind === 'update-available' ? (
          <p className="px-3 pb-3 text-meta text-[color:var(--text-muted)]">
            {words.installedFromThisSourceAt(
              shortCommit(props.install.record.commitSha),
              commitLine(plugin, props.source).sha,
            )}
          </p>
        ) : null}
      </ScrollArea>
      {/* No rule above the footer, or under the header: a dialog is
          separated by space, and the body above fades at its scroll edges. */}
      <div>
        {/* What the buttons under it did or will do, in the part that never scrolls away. */}
        <div className="px-6 pt-3 empty:hidden">
          {failureOf('install')}
          {failureOf('update')}
          {props.report && props.report.tone !== 'error' ? (
            props.report.tone === 'warn' ? (
              <InlineNotice noAction="control-beside" tone="warn">
                {props.report.text}
              </InlineNotice>
            ) : (
              <p role="status" className="text-body text-[color:var(--text-default)]">
                {props.report.text}
              </p>
            )
          ) : plugin.componentsKnown && !props.report ? (
            <p className="text-meta text-[color:var(--text-muted)]">
              {!props.availability.enabled
                ? props.availability.reason
                : !holds
                  ? words.nothingToInstall
                  : complete
                    ? words.allInstalled
                    : words.installAdds(missing.skillIds.length, missing.mcpServerIds.length)}
            </p>
          ) : null}
        </div>
        <ModalFooter>
          {external ? (
            <GhostButton size="md" className="mr-auto" onClick={() => void window.api.openExternal(external)}>
              {isGithubDotComPage(external) ? words.openOnGitHub : words.openInBrowser}
            </GhostButton>
          ) : (
            <span className="mr-auto" />
          )}
          {installed && props.install.kind !== 'not-installed' ? (
            <OutlineButton
              size="md"
              disabled={busy || props.install.record.sourceId === ''}
              onClick={() => props.install.kind !== 'not-installed' && props.onUninstall(props.install.record)}
            >
              {words.removePlugin}
            </OutlineButton>
          ) : null}
          {props.install.kind === 'update-available' ? (
            <PrimaryButton
              size="md"
              busy={busyWith('update')}
              disabled={!busyWith('update') && (!props.availability.enabled || busy || props.reading)}
              onClick={props.onUpdateInstalled}
            >
              {busyWith('update') ? words.updating : words.updateInstalled}
            </PrimaryButton>
          ) : plugin.componentsKnown && holds && !complete ? (
            <PrimaryButton
              size="md"
              busy={busyWith('install')}
              disabled={!busyWith('install') && (!props.availability.enabled || busy || props.reading)}
              onClick={() => void install()}
            >
              {busyWith('install') ? words.installing : installed ? words.installRest : words.installPlugin}
            </PrimaryButton>
          ) : null}
        </ModalFooter>
      </div>
    </Modal>
  )
}

function SkillItemRow({
  skill,
  installed,
  availability,
  workspaceRoot,
  busy,
  busyThis,
  onInstall,
  onRemove,
  failure,
}: {
  skill: ScannedSkill
  installed: boolean
  availability: PluginInstallAvailability
  workspaceRoot: string | null
  busy: boolean
  busyThis: boolean
  onInstall: () => void
  onRemove: () => void
  /** Why the last press of this row's button did not work, under the row. */
  failure: React.ReactNode
}): JSX.Element {
  const dirName = skillDirName(skill.id)
  return (
    <li className="border-b border-[color:var(--border-subtle)] pb-1.5 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-meta text-[color:var(--text-default)]">{skill.name}</span>
          {skill.description ? (
            <span className="block truncate text-micro text-[color:var(--text-subtle)]">{skill.description}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {installed ? (
            <>
              <GhostButton
                size="sm"
                busy={busyThis}
                disabled={!busyThis && busy}
                onClick={onRemove}
                aria-label={words.remove(skill.name)}
              >
                {busyThis ? words.removing : words.remove3}
              </GhostButton>
              <UseSkillInAgentAction
                skillId={dirName}
                skillName={skill.name}
                workspaceRoot={workspaceRoot}
                disabled={busy}
              />
            </>
          ) : (
            <OutlineButton
              size="sm"
              busy={busyThis}
              disabled={!busyThis && (!availability.enabled || busy)}
              onClick={onInstall}
              aria-label={words.install(skill.name)}
            >
              {busyThis ? words.installing : words.install3}
            </OutlineButton>
          )}
        </span>
      </div>
      {failure}
    </li>
  )
}

function McpItemRow({
  server,
  installed,
  availability,
  busy,
  busyThis,
  onInstall,
  onRemove,
  failure,
}: {
  server: ScannedMcpServer
  installed: boolean
  availability: PluginInstallAvailability
  busy: boolean
  busyThis: boolean
  onInstall: () => void
  onRemove: () => void
  /** Why the last press of this row's button did not work, under the row. */
  failure: React.ReactNode
}): JSX.Element {
  const summary = server.transport === 'stdio' ? `${server.command} ${server.args.join(' ')}`.trim() : server.url
  return (
    <li className="border-b border-[color:var(--border-subtle)] pb-1.5 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-meta text-[color:var(--text-default)]">{server.name || server.id}</span>
          {summary ? (
            <span className="block truncate font-mono text-micro text-[color:var(--text-subtle)]">{summary}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {installed ? (
            <GhostButton
              size="sm"
              busy={busyThis}
              disabled={!busyThis && busy}
              onClick={onRemove}
              aria-label={words.remove2(server.name || server.id)}
            >
              {busyThis ? words.removing : words.remove3}
            </GhostButton>
          ) : (
            <OutlineButton
              size="sm"
              busy={busyThis}
              disabled={!busyThis && (!availability.enabled || busy)}
              onClick={onInstall}
              aria-label={words.install2(server.name || server.id)}
            >
              {busyThis ? words.installing : words.install3}
            </OutlineButton>
          )}
        </span>
      </div>
      {failure}
    </li>
  )
}

function ComponentRow({
  label,
  values,
  mono,
  muted,
}: {
  label: string
  values: readonly string[]
  mono?: boolean
  muted?: boolean
}): JSX.Element | null {
  if (values.length === 0) return null
  return (
    <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-3">
      <dt className="text-[color:var(--text-muted)]">{label}</dt>
      <dd
        className={`min-w-0 break-words ${muted ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-default)]'}`}
      >
        <ul className="flex flex-col gap-0.5">
          {values.map((value, index) => (
            <li key={`${index}-${value}`} className={mono ? 'font-mono text-micro' : ''}>
              {value}
            </li>
          ))}
        </ul>
      </dd>
    </div>
  )
}

function describeOrigin(plugin: ScannedPlugin, source: SkillSource, shape: SourceShape): React.ReactNode {
  const origin = plugin.origin
  if (origin.kind === 'linked') {
    return (
      <span>
        <span className="font-mono">{origin.repo ? skillRepoLabel(origin.repo) : origin.url}</span>
        {origin.path ? <span className="font-mono">{` · ${origin.path}`}</span> : null}
        {origin.repo === '' ? ` · ${words.hostedWhereThisAppDoesNotRead}` : ''}
      </span>
    )
  }
  if (origin.kind === 'registry') return words.buildDogMarketplace
  return (
    <span>
      {source.repo ? <span className="font-mono">{skillRepoLabel(source.repo)}</span> : source.name}
      {origin.path ? <span className="font-mono">{` · ${origin.path}`}</span> : null}
      {` · ${SOURCE_SHAPE_LABEL[shape]}`}
    </span>
  )
}

/**
 * The commit this plugin's bytes come from, and whether anybody PINNED it.
 *
 * "Pinned to" is a claim about the marketplace, not about the app: an entry
 * that names a ref and no sha is deliberately floating, and labelling the
 * commit a scan happened to resolve as a pin told a reader the publisher had
 * fixed it there (linked-plugins review, 2026-09-06).
 */
function commitLine(plugin: ScannedPlugin, source: SkillSource): { term: string; sha: string } {
  if (plugin.origin.kind !== 'linked')
    return {
      term: words.pinnedTo,
      sha: shortCommit(source.commitSha),
    }
  if (plugin.origin.sha)
    return {
      term: words.pinnedTo,
      sha: shortCommit(plugin.origin.sha),
    }
  return {
    term: words.readAt,
    sha: shortCommit(plugin.readCommit ?? ''),
  }
}
