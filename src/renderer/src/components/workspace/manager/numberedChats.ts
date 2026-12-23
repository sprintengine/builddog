import { drawnChatKeyOf, type RailChat } from '../sidebar/railChats'

// The attribute the sidebar's chat tree carries (`WorkspaceSidebar`), so the
// window can read its rows in the order they are drawn.
const WORKSPACE_TREE_ATTRIBUTE = 'data-workspace-tree'

/** One chat row of the sidebar's tree: its own key (`data-row-key`) and its chat's (`RailChat.key`). */
type DrawnChatRow = { rowKey: string; chatKey: string }

/**
 * The sidebar's chat rows, top to bottom, as they are drawn — or null when this
 * document has no sidebar tree to read. A collapsed sidebar keeps its rows in
 * the DOM, so this still answers while it is hidden. A chat drawn twice (in
 * Starred and under its project) is two rows here.
 */
function drawnSidebarChatRows(root: ParentNode): DrawnChatRow[] | null {
  const tree = root.querySelector(`[${WORKSPACE_TREE_ATTRIBUTE}]`)
  if (!tree) return null
  const rows: DrawnChatRow[] = []
  for (const row of tree.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
    const chatKey = drawnChatKeyOf(row)
    if (chatKey) rows.push({ rowKey: row.dataset.rowKey ?? chatKey, chatKey })
  }
  return rows
}

/**
 * The keys of the sidebar's chat rows (`RailChat.key`), top to bottom, as they
 * are drawn — or null when this document has no sidebar tree to read.
 */
export function drawnSidebarChatKeys(root: ParentNode): string[] | null {
  return drawnSidebarChatRows(root)?.map((row) => row.chatKey) ?? null
}

/**
 * The rows Primary+1…9 open, in order: for each numbered chat, the first row
 * it is drawn in — the one `numberedChats` counted, so a hint on it names
 * the chord that opens exactly that chat. Empty when there is no sidebar tree.
 */
export function numberedChatRows(root: ParentNode, chats: readonly RailChat[]): DrawnChatRow[] {
  const rows = drawnSidebarChatRows(root)
  if (!rows) return []
  const firstRowOf = new Map<string, DrawnChatRow>()
  for (const row of rows) if (!firstRowOf.has(row.chatKey)) firstRowOf.set(row.chatKey, row)
  return numberedChats(
    rows.map((row) => row.chatKey),
    chats,
  ).flatMap((chat) => firstRowOf.get(chat.key) ?? [])
}

/**
 * The chats Primary+1…9 reach, in order — and the order Primary+` and
 * Primary+Shift+` step through, from the chat on screen (`keep`). The number keys follow the rail as
 * the person sees it — Starred first, then each project's chats by last
 * message, with a collapsed project's rows skipped — so "the third chat" is
 * the third row on screen, whichever machine it runs on. Rows on a Settled or
 * Snoozed shelf are passed over, as the hand-off after a Settle passes over
 * them: a number key is for a chat that is still going. So is a chat whose
 * machine cannot be reached. A row drawn twice counts once.
 *
 * `drawn` is null when there is no sidebar to read; the order of `chats`
 * stands in, with the ones that are passed over left out.
 */
export function numberedChats(
  drawn: readonly string[] | null,
  chats: readonly RailChat[],
  /** The layer of the chat on screen, kept even if it rests: a step goes on from it. */
  keep: string | null = null,
): RailChat[] {
  const byKey = new Map(chats.map((chat) => [chat.key, chat]))
  const keys = new Set(drawn ?? byKey.keys())
  return [...keys].flatMap((key) => {
    const chat = byKey.get(key)
    return chat && (!chat.passedOver || (keep !== null && chat.layerId === keep)) ? [chat] : []
  })
}
