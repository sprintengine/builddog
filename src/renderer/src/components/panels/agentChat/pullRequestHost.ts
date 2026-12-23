import type {
  CreatePullRequestOutcome,
  CreatePullRequestState,
  PullRequestCheckoutPin,
  PushForPullRequestOutcome,
} from '../../../../../shared/git/pull-request-create'
import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { randomId } from '../../../../../shared/random-id'
import { windowStudioClient } from '../../../studio/windowStudioClient'
import { copy } from '../../../../../shared/copy'

// Where the chat's "Create PR" does its work. The button, its dialog and the
// sentences on the strip are the same for every chat (owner ruling
// 2026-10-18: apart from the machine's mark, a remote chat looks and behaves
// as a local one); what differs is which machine reads the checkout, writes
// the draft, pushes and opens the pull request: the Studio that holds the
// chat, over the protocol, this window's own or a paired machine's. Each works in the chat's own checkout,
// with its own text generation settings. Opening the forge's page
// and the clipboard stay on this computer, in front of the person, whichever
// machine did the work.

/** A drafted title and description, or the sentence the dialog shows instead. */
export type PullRequestDraftOutcome = { ok: true; title: string; body: string } | { ok: false; message: string }

/** A draft as a host starts it: refused at once (nothing here can write one), or being written. */
export type PullRequestDraft = { refused: string } | { written: Promise<PullRequestDraftOutcome> }

export type PullRequestHost = {
  /** Whether the checkout is ready to propose; null when it cannot say (not a checkout, no shell to ask). */
  state(): Promise<CreatePullRequestState | null>
  /** Draft a title and description, named so `cancelDraft` can stop it. */
  draft(draftId: string): PullRequestDraft
  cancelDraft(draftId: string): Promise<void>
  push(pin?: PullRequestCheckoutPin): Promise<PushForPullRequestOutcome>
  create(text: { title: string; body: string }, pin?: PullRequestCheckoutPin): Promise<CreatePullRequestOutcome>
  /** Record a pull request it created as the conversation's. */
  link(url: string, title: string): Promise<{ ok: true } | { ok: false; message: string }>
}

const draftFailed = (message: string) => copy.panels.agentChat.pullRequestHost.theDraftCouldNotBe(message)

/** What a host asks of a Studio: its calls. */
type PullRequestStudio = Pick<StudioClient, 'request'>

/**
 * A chat on this window's Studio, every step asked of that Studio
 * (`pull-request-create`), in the chat's own checkout there, with its own
 * text generation settings. It records a pull request it creates as the
 * chat's itself, so `link` here only says how that went.
 *
 * A chat on another machine names it (`machine`): what went wrong is put right
 * there ("run gh auth login"), so its failures say where they happened.
 */
export function studioPullRequestHost(
  conversation: { workspaceId: string; agentId: string },
  client: () => Promise<PullRequestStudio> = windowStudioClient,
  machine: string | null = null,
): PullRequestHost {
  const said = (message: string) =>
    machine ? copy.panels.agentChat.pullRequestHost.onMachine(machine, message) : message
  const recorded = new Map<string, { ok: true } | { ok: false; message: string }>()
  const failed = (error: unknown) => (error instanceof Error ? error.message : String(error))
  return {
    state: async () => {
      const connected = await client().catch(() => null)
      if (!connected) return null
      const read = await connected.request('pullRequests.createState', { conversation }).catch(() => null)
      return read?.state ?? null
    },
    draft: (draftId) => ({
      written: client()
        .then((connected) => connected.request('pullRequests.draft', { conversation, draftId }))
        .then((result) =>
          result.ok
            ? { ok: true as const, title: result.title, body: result.body }
            : // Text generation being off is said as it is, not as a failure.
              {
                ok: false as const,
                message: result.code === 'text_generation_off' ? result.message : draftFailed(result.message),
              },
        )
        .catch((error: unknown) => ({ ok: false as const, message: draftFailed(failed(error)) })),
    }),
    cancelDraft: async (draftId) => {
      await client()
        .then((connected) => connected.request('pullRequests.draftCancel', { conversation, draftId }))
        .catch(() => undefined)
    },
    push: (pin) =>
      client()
        .then((connected) =>
          connected.request('pullRequests.push', { conversation, commandId: randomId(), ...(pin ? { pin } : {}) }),
        )
        .catch((error: unknown) => ({ ok: false as const, message: failed(error) }))
        .then((pushed) => (pushed.ok ? pushed : { ...pushed, message: said(pushed.message) })),
    create: async (text, pin) => {
      const created = await client()
        .then((connected) =>
          connected.request('pullRequests.create', {
            conversation,
            commandId: randomId(),
            ...text,
            ...(pin ? { pin } : {}),
          }),
        )
        .catch((error: unknown) => ({ ok: false as const, message: failed(error) }))
      if (!created.ok) return { ...created, message: said(created.message) }
      if (created.kind !== 'created')
        return 'reason' in created && created.reason ? { ...created, reason: said(created.reason) } : created
      recorded.set(
        created.url,
        created.recorded
          ? { ok: true }
          : { ok: false, message: created.recordMessage ?? copy.panels.agentChat.pullRequestHost.itWasNotRecorded },
      )
      return { ok: true, kind: 'created', url: created.url }
    },
    link: async (url) => {
      const outcome = recorded.get(url) ?? { ok: true }
      recorded.delete(url)
      return outcome
    },
  }
}
