import { createContext, useContext, useState, type JSX } from 'react'
import type { ConversationSubagentPlace } from '../../../../../../packages/conversation-protocol/src/public'
import type { ConversationCliRuntimeOverrides } from '../../../../../shared/conversation-runtime'
import type { ExecutionHostId } from '../../../../../shared/execution-host'
import { copy } from '../../../../../shared/copy'
import { isCustomAgentCli } from '../../../../../shared/custom-agents'
import { placeSubagentSignIns, type SubagentMention } from '../../../../../shared/subagent-sign-in-place'
import { showToast } from '../../../store/toastStore'
import { OutlineButton } from '../../ui'
import { ChatSignIn } from './ChatSignIn'
import type { StudioSubagent } from './chatSubagents'
import { failureSignsIn } from './cliSignIn'
import type { TranscriptEntry } from './conversationProjection'
import { ConversationTransportProvider } from './conversationTransport'
import { chatHostIdOf } from './paneChat'
import { SignInWords } from './signInWords'
import { harnessName } from './subagentIcon'
import { subagentTasked } from './subagentStartRow'
import { placedTransport, useChatOfPlace } from './threadPlaces'
import { useChatSignIn, type ChatSignInWays } from './useChatSignIn'

// A sub-agent whose CLI is not signed in has that CLI's sign-in in the chat that
// started it, under the row that says it failed, so nobody has to open it to
// see why it ended. Until that row is there, the sign-in is under the steps of
// the turn that started it.
// The server that ran the sign-in gives the sub-agent its task again once it
// has finished (subagent-sign-in.ts), so nothing here does.

type ChatSubagents = {
  signInPlaces: ReturnType<typeof subagentSignInPlaces>
  workspaceId: string
  /** The chat as the server that runs it knows it. */
  chatId: string
  chatHostId: ExecutionHostId | undefined
  cliRuntimes: ConversationCliRuntimeOverrides
}

const ChatSubagentsContext = createContext<ChatSubagents | null>(null)

// The bare context rather than a component around it: the chat's body draws it
// on every key press, and a context whose value stays the same costs no render.
export const ChatSubagentsProvider = ChatSubagentsContext.Provider

/** Where the chat shows each sign-in that its sub-agents wait for (`placeSubagentSignIns`). */
export function subagentSignInPlaces(
  entries: readonly TranscriptEntry[],
  subagents: readonly StudioSubagent[],
): ReadonlyMap<string, StudioSubagent & { providerId: string }> {
  const waiting = new Map<string, StudioSubagent & { providerId: string }>()
  for (const subagent of subagents) {
    const { providerId } = subagent
    if (subagent.failure?.kind === 'auth_expired' && providerId) waiting.set(subagent.id, { ...subagent, providerId })
  }
  if (waiting.size === 0) return NO_PLACES
  return placeSubagentSignIns(
    entries.flatMap((entry): SubagentMention[] => {
      if (entry.kind === 'tool') return [{ step: entry.id, subagentId: subagentTasked(entry) }]
      if (entry.kind !== 'user' || !entry.origin?.notices) return []
      return [{ row: entry.id, notices: entry.origin.notices }]
    }),
    waiting,
  )
}

const NO_PLACES: ReturnType<typeof subagentSignInPlaces> = new Map()

/**
 * One sign-in, by the best way there is: its own button, else a terminal's,
 * else the agent's own words where `says` has them, else the command in words.
 */
export function SignInOffer({
  ways,
  cli,
  name,
  says,
}: {
  ways: ChatSignInWays
  cli: string | null
  name: string
  says?: string | null
}): JSX.Element {
  const [opening, setOpening] = useState(false)
  const { flow, open } = ways
  if (flow) return <ChatSignIn flow={flow} onSignedIn={() => undefined} />
  if (!open)
    return (
      <p className="mt-1 text-meta text-[color:var(--text-muted)]">{says || <SignInWords cli={cli} name={name} />}</p>
    )
  const signIn = async () => {
    setOpening(true)
    const opened = await open()
    setOpening(false)
    if (!opened.ok) showToast({ title: opened.message, tone: 'error' })
  }
  return (
    <div className="mt-1">
      <OutlineButton size="sm" onClick={() => void signIn()} disabled={opening}>
        {copy.panels.agentChat.timelineRows.signInTo(ways.name ?? name)}
      </OutlineButton>
    </div>
  )
}

/** The ways that can help with a sub-agent's failure, and the words of an agent that the person added. */
export function subagentSignInOffer(
  ways: ChatSignInWays,
  { cli, failure, error }: Pick<StudioSubagent, 'cli' | 'failure' | 'error'>,
): { ways: ChatSignInWays; says?: string | null } {
  if (!isCustomAgentCli(cli)) return { ways }
  return { ways: failureSignsIn(cli, failure) ? ways : { ...ways, open: undefined }, says: error }
}

/**
 * The sign-in of a thread on another machine than its project: that machine's
 * CLI, over this window's own way there, and in words where there is none.
 */
function SignInElsewhere({
  subagent,
  elsewhere,
  chat,
}: {
  subagent: StudioSubagent
  elsewhere: ConversationSubagentPlace
  chat: ChatSubagents
}): JSX.Element {
  const placed = useChatOfPlace(elsewhere)
  if (!placed)
    return (
      <p className="mt-1 text-meta text-[color:var(--text-muted)]">
        {copy.projects.thread.signInThere(subagent.name, elsewhere.machine)}
      </p>
    )
  const transport = placedTransport(placed, subagent.id)
  return (
    <ConversationTransportProvider value={transport}>
      <SubagentSignIn
        subagent={subagent}
        chat={{ ...chat, chatId: placed.chatId, chatHostId: chatHostIdOf(transport.environment.route, null) }}
      />
    </ConversationTransportProvider>
  )
}

function SubagentSignIn({ subagent, chat }: { subagent: StudioSubagent; chat: ChatSubagents }): JSX.Element {
  const ways = useChatSignIn({ ...chat, agentId: subagent.id, providerId: subagent.providerId })
  return (
    <SignInOffer
      {...subagentSignInOffer(ways, subagent)}
      cli={subagent.cli}
      name={subagent.cli ? harnessName(subagent.cli) : subagent.name}
    />
  )
}

/** The sign-ins that belong at these places of the chat, by a step's id or by `noticePlace`. */
export function SubagentSignInsAt({ places }: { places: readonly string[] }): JSX.Element | null {
  const chat = useContext(ChatSubagentsContext)
  const waiting = chat ? places.flatMap((place) => chat.signInPlaces.get(place) ?? []) : []
  if (!chat || waiting.length === 0) return null
  return (
    <div data-copy-exclude="" className="mb-3 flex flex-col gap-1.5">
      {waiting.map((subagent) =>
        subagent.elsewhere ? (
          <SignInElsewhere key={subagent.id} subagent={subagent} elsewhere={subagent.elsewhere} chat={chat} />
        ) : (
          <SubagentSignIn key={subagent.providerId} subagent={subagent} chat={chat} />
        ),
      )}
    </div>
  )
}
