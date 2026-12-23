import type { CustomAgentService } from '../custom-agents/custom-agent-service'
import type { McpServerForm } from '../mcp-servers/mcp-server-form'
import type {
  AgentLaunchSettingsRecord,
  AgentLaunchSettingsSnapshot,
  AgentLaunchSettingsWriteAck,
  CommitMessageDraftRequest,
  HeldPersonSettings,
  PersonSettings,
} from '../../../packages/studio-protocol/src/public'
import type { DiagnosticLogInput } from '../../shared/electron-api'
import type { CliModelDiscoveryInput, CliModelDiscoveryResult } from '../../shared/ipc/cli-model-discovery'
import type {
  ChatTitleRequest,
  CommitMessageRequest,
  CommitMessageResult,
  TextGenerationResult,
} from '../../shared/text-generation/contract'
import { normalizeWritingStyle, type TextGenerationWritingStyle } from '../../shared/text-generation/writing-style'
import { readCommitMessageDraftInput, type CommitMessageDraftInputOutcome } from '../../main/commit-message-draft'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import { createDraftRuns, folderOf } from '../../main/ipc/text-generation-draft'
import type { AgentLaunchSettingsStore, AgentLaunchSettingsWriteResult } from '../../main/launch-settings-store'
import { discoverAndBroadcastCliModels, onCliModelsChanged } from '../../main/model-discovery/discovery-pass'
import { generateChatTitle, generateCommitMessage } from '../../main/text-generation/text-generation-service'
import type { TextGenerationSettingsStore } from '../../main/text-generation/text-generation-settings-store'
import type { SettledChatsSettings } from '../../shared/workspace-settlement'
import type { PersonSettingsReceiver } from '../core/person-settings-receiver'
import { copy } from '../../shared/copy'

// What every launch on this Studio reads, and what its CLIs write for it, as
// the Studio protocol serves them (`launchSettings.*`, `cliModels.*`,
// `textGeneration.*`, `commitMessage.*`): one domain the RPC router answers
// from, for the app's own windows and every other client alike.
//
// - Launch settings. A client reads the record (`get`), writes to it only
//   through partial patches (`update`), and offers its old local copy once
//   through `migrate`, which the store takes only while it holds no record.
//   Every write that changes the record, whoever made it, is told to every
//   follower with the new record, so clients never push copies at one another.
//   Every answer waits for its write to settle and says whether the record is
//   on disk: a window deletes its local copy only on an answer that says so.
// - Models. A discovery pass a client asks for runs here, where the catalog
//   cache is, and every catalog it produced is told to every follower.
// - Text. A chat's title and a commit message, written by the person's own
//   CLI. Neither throws: a failure is `{ ok: false, code, message }`, which
//   the client shows or (a title) quietly ignores. A failure is written to the
//   diagnostics log, at `info`, because a missing title is nothing the person
//   has to act on, and without the line a refused model looks exactly like a
//   feature that never ran.
// - The titles setting, the writing style and Settled chats. This Studio keeps
//   them, because the home machine changes them with no window open. A window
//   follows them (`personSettings.held`, `personSettings.changed`) and sends
//   what the person chooses in it.
// - The person's settings. A server that a desktop owns takes them from that
//   desktop (`personSettings.apply`); a desktop's own server has none to take.

export type StudioAgentSettings = {
  launchSettings(): Promise<AgentLaunchSettingsSnapshot>
  updateLaunchSettings(patch: unknown): Promise<AgentLaunchSettingsWriteAck>
  onLaunchSettingsChanged(listener: (record: AgentLaunchSettingsRecord) => void): () => void
  discoverModels(input: CliModelDiscoveryInput): Promise<CliModelDiscoveryResult>
  onModelsChanged(listener: (result: CliModelDiscoveryResult) => void): () => void
  /** The titles setting, the writing style and Settled chats, each null until one was chosen. */
  heldSettings(): HeldPersonSettings
  onHeldSettingsChanged(listener: (held: HeldPersonSettings) => void): () => void
  setTextGenerationSettings(settings: unknown): void
  /** Take the person's settings from the desktop that owns this server; null where none is taken. */
  applyPersonSettings: ((settings: PersonSettings) => void) | null
  chatTitle(request: ChatTitleRequest): Promise<TextGenerationResult>
  /**
   * Draft a commit message for a checkout's staged changes. `draftKey` names
   * the run so `cancelCommitMessage` can stop it; the caller keys it by client,
   * so one client never stops another's.
   */
  draftCommitMessage(request: CommitMessageDraftRequest, draftKey: string | null): Promise<CommitMessageResult>
  cancelCommitMessage(draftKey: string): void
  /** The agents that the person added here; absent where none can be. */
  customAgents?: CustomAgentService
  /** Adds and changes the person's MCP servers. */
  mcpServerForm?: McpServerForm
}

export type StudioAgentSettingsDeps = {
  launchSettings: Pick<AgentLaunchSettingsStore, 'getSnapshot' | 'update' | 'subscribe'>
  textGenerationSettings: Pick<TextGenerationSettingsStore, 'get' | 'known' | 'set' | 'subscribe'>
  settledChatsSettings: { get(): SettledChatsSettings; known(): boolean; subscribe(listener: () => void): () => void }
  /** Where the person's settings from a desktop are taken; absent on a desktop. */
  personSettings?: PersonSettingsReceiver | null
  customAgents?: CustomAgentService
  mcpServerForm?: McpServerForm
  discover?: (input: CliModelDiscoveryInput) => Promise<CliModelDiscoveryResult>
  onModelsChanged?: (listener: (result: CliModelDiscoveryResult) => void) => () => void
  generateTitle?: (request: ChatTitleRequest) => Promise<TextGenerationResult>
  gatherCommit?: (repoRoot: string, style: TextGenerationWritingStyle) => Promise<CommitMessageDraftInputOutcome>
  generateCommit?: (request: CommitMessageRequest) => Promise<CommitMessageResult>
  log?: (entry: DiagnosticLogInput) => Promise<unknown>
}

async function ack(result: AgentLaunchSettingsWriteResult): Promise<AgentLaunchSettingsWriteAck> {
  return { ok: true, record: result.record, changed: result.changed, persisted: await result.persisted }
}

export function createStudioAgentSettings(deps: StudioAgentSettingsDeps): StudioAgentSettings {
  const generateTitle = deps.generateTitle ?? generateChatTitle
  const gather = deps.gatherCommit ?? readCommitMessageDraftInput
  const generateCommit = deps.generateCommit ?? generateCommitMessage
  const log = deps.log ?? writeDiagnosticLog
  const note = (entry: DiagnosticLogInput) => log(entry).catch(() => undefined)
  const drafts = createDraftRuns()
  const heldSettings = (): HeldPersonSettings => {
    const { textGenerationSettings: titles, settledChatsSettings: settled } = deps
    return {
      textGeneration: titles.known() ? titles.get() : null,
      settledChats: settled.known() ? settled.get() : null,
    }
  }

  return {
    launchSettings: () => deps.launchSettings.getSnapshot(),
    updateLaunchSettings: (patch) => ack(deps.launchSettings.update(patch, 'ui')),
    onLaunchSettingsChanged: (listener) => deps.launchSettings.subscribe(listener),
    discoverModels: (input) => (deps.discover ?? discoverAndBroadcastCliModels)(input),
    onModelsChanged: (listener) => (deps.onModelsChanged ?? onCliModelsChanged)(listener),
    heldSettings,
    onHeldSettingsChanged(listener) {
      const stops = [deps.textGenerationSettings, deps.settledChatsSettings].map((store) =>
        store.subscribe(() => listener(heldSettings())),
      )
      return () => stops.forEach((stop) => stop())
    },
    setTextGenerationSettings: (settings) => deps.textGenerationSettings.set(settings),
    ...(deps.customAgents ? { customAgents: deps.customAgents } : {}),
    ...(deps.mcpServerForm ? { mcpServerForm: deps.mcpServerForm } : {}),
    applyPersonSettings: deps.personSettings ? (settings) => deps.personSettings!.apply(settings) : null,

    async chatTitle(request) {
      const result = await generateTitle(request)
      if (!result.ok) {
        const { cli, model, reasoning } = request.engine
        await note({
          level: 'info',
          source: 'agents',
          // not-copy: A title in the diagnostics log file, which no window shows.
          title: 'Chat title not generated',
          message: `${[cli, model, reasoning].filter(Boolean).join(' · ')}: ${result.code} — ${result.message}`,
        })
      }
      return result
    },

    // Git reads the staged changes of a checkout on this machine (or in one of
    // its WSL distributions, which the git runner routes to), and the person's
    // own CLI drafts the message. A checkout on an SSH machine has its git
    // there, and its path is no absolute path here, so it is refused in words
    // rather than read from this disk.
    async draftCommitMessage(request, draftKey) {
      const repoRoot = folderOf(request.repoRoot)
      if (!repoRoot)
        return {
          ok: false,
          code: 'unsupported',
          message: copy.server.agentSettings.agentSettingsDomain.onlyACheckoutOnThis,
        }
      const writingStyle = normalizeWritingStyle(request.writingStyle)
      const result = await drafts.run(draftKey, async (signal): Promise<CommitMessageResult> => {
        const gathered = await gather(repoRoot, writingStyle)
        if (!gathered.ok) return { ok: false, code: 'unsupported', message: gathered.message }
        if (signal.aborted)
          return {
            ok: false,
            code: 'cancelled',
            message: copy.server.agentSettings.agentSettingsDomain.theDraftWasStopped,
          }
        return generateCommit({
          input: gathered.input,
          engine: request.engine,
          ...(request.cliRuntimes ? { cliRuntimes: request.cliRuntimes } : {}),
          signal,
        })
      })
      if (!result.ok && result.code !== 'cancelled') {
        await note({
          level: 'info',
          source: 'agents',
          // not-copy: A title in the diagnostics log file, which no window shows.
          title: 'Commit message not drafted',
          message: `${request.engine.cli}: ${result.code} — ${result.message}`,
        })
      }
      return result
    },
    cancelCommitMessage: (draftKey) => drafts.cancel(draftKey),
  }
}
