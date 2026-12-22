import { createContext, useContext, useState, type ComponentProps, type JSX, type ReactNode } from 'react'
import type { ConversationCliRuntimeOverrides } from '../../../../../shared/conversation-runtime'
import type { ExecutionHostId } from '../../../../../shared/execution-host'
import { copy } from '../../../../../shared/copy'
import { showToast } from '../../../store/toastStore'
import { OutlineButton } from '../../ui'
import { ChatSignIn } from './ChatSignIn'
import type { StudioSubagent } from './chatSubagents'
import type { TranscriptToolEntry } from './conversationProjection'
import { SignInWords } from './signInWords'
import { harnessName } from './subagentIcon'
import { SubagentTypesProvider } from './subagentStatus'
import { subagentTasked } from './subagentStartRow'
import { useChatSignIn, type ChatSignInWays } from './useChatSignIn'

// A sub-agent whose CLI is not signed in has that CLI's sign-in under its row
// in the chat that started it, so nobody has to open it to see why it ended.
// The server that ran the sign-in gives the sub-agent its task again once it
// has finished (subagent-sign-in.ts), so nothing here does.

type ChatSubagents = {
  subagents: readonly StudioSubagent[]
  workspaceId: string
  /** The chat as the server that runs it knows it. */
  chatId: string
  chatHostId: ExecutionHostId | undefined
  cliRuntimes: ConversationCliRuntimeOverrides
}

const ChatSubagentsContext = createContext<ChatSubagents | null>(null)

/** What the transcript's rows read of the sub-agents: the CLI's own by their types, and Studio's with where they run. */
export function TranscriptSubagentsProvider({
  types,
  chat,
  children,
}: {
  types: ComponentProps<typeof SubagentTypesProvider>['value']
  chat: ChatSubagents
  children: ReactNode
}): JSX.Element {
  return (
    <SubagentTypesProvider value={types}>
      <ChatSubagentsContext.Provider value={chat}>{children}</ChatSubagentsContext.Provider>
    </SubagentTypesProvider>
  )
}

/** The sub-agents that wait for a sign-in, one for each CLI: signing in to it once serves them all. */
export function subagentsToSignIn(
  tools: readonly TranscriptToolEntry[],
  subagents: readonly StudioSubagent[],
): StudioSubagent[] {
  const byProvider = new Map<string, StudioSubagent>()
  for (const tool of tools) {
    const id = subagentTasked(tool)
    const subagent = id ? subagents.find((candidate) => candidate.id === id) : undefined
    if (subagent?.failure?.kind !== 'auth_expired' || !subagent.providerId) continue
    if (!byProvider.has(subagent.providerId)) byProvider.set(subagent.providerId, subagent)
  }
  return [...byProvider.values()]
}

/** One sign-in, by the best way there is: its own button, else a terminal's, else the command in words. */
export function SignInOffer({
  ways,
  cli,
  name,
}: {
  ways: ChatSignInWays
  cli: string | null
  name: string
}): JSX.Element {
  const [opening, setOpening] = useState(false)
  const { flow, open } = ways
  if (flow) return <ChatSignIn flow={flow} onSignedIn={() => undefined} />
  if (!open)
    return (
      <p className="mt-1 text-meta text-[color:var(--text-muted)]">
        <SignInWords cli={cli} name={name} />
      </p>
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

function SubagentSignIn({ subagent, chat }: { subagent: StudioSubagent; chat: ChatSubagents }): JSX.Element {
  const ways = useChatSignIn({ ...chat, agentId: subagent.id, providerId: subagent.providerId })
  return <SignInOffer ways={ways} cli={subagent.cli} name={subagent.cli ? harnessName(subagent.cli) : subagent.name} />
}

/** The sign-ins that the sub-agents of one turn wait for, under that turn's steps. */
export function TurnSubagentSignIns({ tools }: { tools: readonly TranscriptToolEntry[] }): JSX.Element | null {
  const chat = useContext(ChatSubagentsContext)
  const waiting = chat ? subagentsToSignIn(tools, chat.subagents) : []
  if (!chat || waiting.length === 0) return null
  return (
    <div data-copy-exclude="" className="mb-3 flex flex-col gap-1.5">
      {waiting.map((subagent) => (
        <SubagentSignIn key={subagent.providerId} subagent={subagent} chat={chat} />
      ))}
    </div>
  )
}
