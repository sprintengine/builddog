import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { classifyLinkToken, type LinkTokenContext } from '../../../../../shared/links/classifyLinkToken'
import { ChipButton, LinkButton, Tooltip } from '../../ui'
import { FileTypeGlyph } from '../../ui/FileTypeGlyph'
import { closeAgentSurfaces } from './agentSurface/agentSurfaceSessions'
import { TerminalLinkMenu } from '../../terminal/TerminalLinkMenu'
import { openFileSurface } from '../../../utils/openFileSurface'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { availableFolderOpenTargets, resolveFolderOpenPrimary } from '../../workspace/openInEditorTargets'
import { resolveTerminalFileReferencePath, withoutRepeatedWorkspacePrefix } from '../../../utils/terminalFileLinks'
import { showToast } from '../../../store/toastStore'
import { StreamingMarkdown } from './StreamingMarkdown'
import { useReplyStreaming } from '../../../utils/replyStreaming'
import { ConversationCodeBlock, ConversationReplyCodeBlock } from './ConversationCodeBlock'
import { ConversationImage } from './ConversationImage'
import { ConversationMedia } from './ConversationMedia'
import { linkWords, WebLink } from './WebLink'
import { renderMarkdown } from '../../../utils/markdown'
import { useConversationTransport } from './conversationTransport'
import { chatFileToOpen, chatMachineKey, useShellReach, type ShellReach } from './shellReach'
import { hostPlatform } from '../../../clientCapabilities'
import { revealLabel } from '../../../utils/revealLabel'
import { parseModelLink } from '../../../../../shared/chat-reference'
import { parseArtifactLink, parseChatLink } from '../../../../../../packages/studio-protocol/src/chat-link'
import { ArtifactLinkText } from './artifacts/ArtifactLinkText'
import { ChatLinkText } from './ChatLinkText'
import { chatMediaSource } from '../../../../../shared/links/imageSource'
import { parseQuoteHref } from '../../../../../shared/chat-quotes'
import { SentQuoteChip } from './chatQuotes'
import { plainPathOf } from '../../../../../shared/machine-paths'
import { plainFilePath } from '../../../../../shared/paths'
import { StudioError } from '../../../../../../packages/client-runtime/src/public'
import { copy } from '../../../../../shared/copy'

export type ConversationLinkContext = {
  workspaceId: string
  cwd: string
  workspaceRoot: string
  agentId?: string
  /** What the view's memory (its open rows, where it was left) is filed under: the chat's `chatMemoryKey`. */
  viewKey: string
  /** The chat's provider, as its binding has it: a chat on a paired machine has no record here to read it from. */
  providerId?: string
}
const LinkContext = createContext<ConversationLinkContext | null>(null)
export function ConversationLinkProvider({
  children,
  ...value
}: ConversationLinkContext & { children: React.ReactNode }) {
  const { workspaceId, cwd, workspaceRoot, agentId, providerId, viewKey } = value
  const stable = useMemo(
    () => ({ workspaceId, cwd, workspaceRoot, agentId, providerId, viewKey }),
    [workspaceId, cwd, workspaceRoot, agentId, providerId, viewKey],
  )
  // The sessions of the surfaces that the view drew end with the view.
  useEffect(() => () => closeAgentSurfaces(viewKey), [viewKey])
  return <LinkContext.Provider value={stable}>{children}</LinkContext.Provider>
}
export function useConversationLinkContext() {
  return useContext(LinkContext)
}

/**
 * The folders a relative path in the transcript is read from, as the chat's
 * own machine spells them: an SSH machine's `ssh://<id>/…` is joined and
 * normalized as the plain path it is there.
 */
function chatPathRoots(context: Pick<ConversationLinkContext, 'cwd' | 'workspaceRoot'> | null) {
  return {
    executionRoot: context && plainPathOf(context.cwd),
    workspaceRoot: context && plainPathOf(context.workspaceRoot),
  }
}

/**
 * The file that a path in the transcript names, as the chat's machine is asked
 * for it, or null where it names none. A machine other than the window's own
 * takes only its own plain spelling.
 */
export function chatFilePath(
  path: string,
  context: Pick<ConversationLinkContext, 'cwd' | 'workspaceRoot'> | null,
  reach: Pick<ShellReach, 'openDocument'>,
): string | null {
  const resolved = resolveTerminalFileReferencePath(path, chatPathRoots(context))
  return resolved && !reach.openDocument ? plainFilePath(resolved) : resolved
}

// What each resolved path turned out to be on its chat's machine, asked once
// per machine and path: a transcript repeats the same few paths, and a row
// re-mounting under the virtual list must not re-ask. Bounded, least recently
// used out, since a window stays open for days of transcripts.
const MAX_PATH_KINDS = 2_000
const pathKinds = new Map<string, 'file' | 'other'>()
const pathKindKey = (machine: string, path: string): string => `${machine}\n${path}`
function knownPathKind(machine: string, path: string): 'file' | 'other' | undefined {
  const key = pathKindKey(machine, path)
  const kind = pathKinds.get(key)
  if (kind !== undefined) {
    pathKinds.delete(key)
    pathKinds.set(key, kind)
  }
  return kind
}
function rememberPathKind(machine: string, path: string, kind: 'file' | 'other'): void {
  const key = pathKindKey(machine, path)
  pathKinds.delete(key)
  pathKinds.set(key, kind)
  if (pathKinds.size > MAX_PATH_KINDS) pathKinds.delete(pathKinds.keys().next().value!)
}

// A path in prose or inline code is a link only when it is a FILE that exists
// on the chat's machine. Before that disk has answered, a path whose last segment has an
// extension reads as one (nearly always right, and it keeps the text from
// changing under the reader); one without — `/Users/dev/project` — reads as text,
// because it is far more often a folder. The answer then settles it either way.
// A fallback candidate passes `guessFromName: false`: it is a link only once
// the disk has said it is a file, never on the strength of its extension.
function useExistingFile(resolved: string | null | undefined, path: string | null, guessFromName = true): boolean {
  const transport = useConversationTransport()
  const files = transport.services.files
  const machine = chatMachineKey(transport.environment)
  const guess = (): boolean => {
    const known = resolved ? knownPathKind(machine, resolved) : undefined
    if (known) return known === 'file'
    if (!guessFromName) return false
    return /\.[A-Za-z0-9]+$/u.test((resolved ?? path ?? '').split(/[\\/]/).at(-1) ?? '')
  }
  const [isFile, setIsFile] = useState(guess)
  useEffect(() => {
    if (!resolved) return
    const known = knownPathKind(machine, resolved)
    if (known) {
      setIsFile(known === 'file')
      return
    }
    if (!files.canStat) return
    let cancelled = false
    void files
      .stat(resolved)
      .then(
        (stat) => {
          rememberPathKind(machine, resolved, stat.isFile ? 'file' : 'other')
          return stat.isFile
        },
        (error: unknown) => {
          // Only the machine's own answer is kept: an ask lost with the
          // connection says nothing about the file, and is made again.
          if (error instanceof StudioError) rememberPathKind(machine, resolved, 'other')
          return false
        },
      )
      .then((found) => {
        if (!cancelled) setIsFile(found)
      })
    return () => {
      cancelled = true
    }
  }, [resolved, files, machine])
  return isFile
}

export const ConversationFileLink = React.memo(function ConversationFileLink({
  token,
  source = 'text',
  label: givenLabel,
  variant = 'inline',
  ink = 'accent',
}: {
  token: string
  source?: LinkTokenContext['source']
  // What a markdown link says (`[the docs](…)`); shown in place of the target.
  label?: React.ReactNode
  /**
   * `inline` (the default) is a path inside prose or inline code: the text
   * itself, at the text's own size and line height — never a boxed chip
   * mid-sentence, never shortened. `chip` is a file standing as an object in
   * its own right: one the person attached to a message, or a tool row's
   * subject. Either is a link only when it names a file on the chat's machine.
   */
  variant?: 'inline' | 'chip'
  /**
   * An inline link's ink. `accent` (the default) is a path inside prose, where
   * the colour is what makes it findable. `quiet` is a path beside a tool row's
   * label: it is metadata there, and an accent path on every row would out-shout
   * the rows themselves.
   */
  ink?: 'accent' | 'quiet'
}) {
  const context = useContext(LinkContext)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  // A path names a file on the chat's own machine: that machine is asked about
  // it, and it opens by the spelling this window's file pane asks the machine
  // by, never as a same-named file of this disk.
  const transport = useConversationTransport()
  const reach = useShellReach()
  const { route } = transport.environment
  const machine = chatMachineKey(transport.environment)
  const opensAs = (path: string | null): string | null => path && chatFileToOpen(path, reach, route)
  const target = classifyLinkToken(token, {
    source,
    cwd: context?.cwd,
    platform: hostPlatform() || 'darwin',
  })
  const roots = chatPathRoots(context)
  const literal = target?.type === 'file' ? chatFilePath(target.path, context, reach) : null
  const literalIsFile = useExistingFile(opensAs(literal) ? literal : null, target?.type === 'file' ? target.path : null)
  // A path from the repository's root, in a workspace opened at a subfolder of
  // it, is tried without the folders it repeats once the literal path is not
  // a file there.
  const base = roots.executionRoot || roots.workspaceRoot
  const repeated =
    target?.type === 'file' && !literalIsFile && base ? withoutRepeatedWorkspacePrefix(target.path, base) : null
  const fallback = repeated ? chatFilePath(repeated, context, reach) : null
  const fallbackIsFile = useExistingFile(opensAs(fallback) ? fallback : null, null, false) && fallback !== null
  const existingFile = literalIsFile || fallbackIsFile
  const resolved = !literalIsFile && fallbackIsFile ? fallback : literal
  const opened = opensAs(resolved)
  if (!target) return <>{givenLabel ?? token}</>
  if (target.type === 'url') {
    const href = /^[a-z]+:/i.test(target.href) ? target.href : `https://${target.href}`
    return <WebLink href={href}>{givenLabel ?? token}</WebLink>
  }
  // A folder, or a path that is not on the chat's machine, is text — in a
  // sentence, and as a tool row's subject alike. Only a file gets a link, and
  // only a file gets a file's glyph.
  if (!existingFile || !opened) return <>{givenLabel ?? token}</>
  const label = target.path.split(/[\\/]/).slice(-2).join('/') + (target.line ? `:${target.line}` : '')
  const report = (message: string) => showToast({ tone: 'error', title: message })
  async function open(external: boolean) {
    if (!context || !resolved || !opened || target?.type !== 'file') return
    try {
      const stat = await transport.services.files.stat(resolved)
      if (!stat.isFile) {
        rememberPathKind(machine, resolved, 'other')
        report(copy.panels.agentChat.conversationLinks.fileNotFound(target.path))
        return
      }
      const name = resolved.split(/[\\/]/).at(-1) ?? resolved
      // An editor of this computer's opens only this computer's files.
      if (external && reach.sameDisk) {
        const available = availableFolderOpenTargets(await window.api.listFolderOpenTargets()).filter(
          (id) => id !== 'finder',
        )
        const editor = resolveFolderOpenPrimary(
          available,
          useWorkspaceStore.getState().appSettings.lastFolderOpenTarget,
        )
        if (!editor) {
          report(copy.panels.agentChat.conversationLinks.noExternalEditorIsAvailable)
          return
        }
        const result = await window.api.openFolderInTarget({ target: editor, path: resolved })
        if (!result.ok) report(result.message)
      } else
        openFileSurface({
          workspaceId: context.workspaceId,
          path: opened,
          name,
          lineNumber: target.line,
          column: target.col,
          rootPath: opensAs(context.cwd) || undefined,
        })
    } catch {
      report(copy.panels.agentChat.conversationLinks.fileNotFound(target.path))
    }
  }
  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }
  return (
    <>
      {variant === 'inline' ? (
        // The kit's inline link at the surrounding text's size: inside a
        // `<code>` it keeps the code's mono face and box, inside prose the
        // prose's, and it sits on the line's baseline without growing it.
        <LinkButton
          ink={ink}
          underline="hover"
          size="inherit"
          aria-label={copy.panels.agentChat.conversationLinks.open(token)}
          title={resolved ?? token}
          onClick={(event) => void open(event.metaKey || event.ctrlKey)}
          onContextMenu={onContextMenu}
        >
          {givenLabel ?? token}
        </LinkButton>
      ) : (
        <Tooltip content={token}>
          <ChipButton
            tone="neutral"
            variant="outline"
            aria-label={copy.panels.agentChat.conversationLinks.open(token)}
            onClick={(event) => void open(event.metaKey || event.ctrlKey)}
            onContextMenu={onContextMenu}
          >
            <FileTypeGlyph name={target.path} className="icon-xs" />
            <span>{givenLabel ?? label}</span>
          </ChipButton>
        </Tooltip>
      )}
      {menu && context ? (
        <TerminalLinkMenu
          workspaceId={context.workspaceId}
          target={{ kind: 'file', resolvedPath: opened, isDirectory: false, workspaceRoot: context.workspaceRoot }}
          x={menu.x}
          y={menu.y}
          line={target.line}
          column={target.col}
          onClose={() => setMenu(null)}
          onError={report}
          // The system's file manager shows only a file of this computer's.
          revealInSystemLabel={reach.revealInFolder ? revealLabel(hostPlatform()) : undefined}
        />
      ) : null}
    </>
  )
})

export function splitProseLinkToken(token: string): { prefix: string; body: string; suffix: string } {
  const prefix = /^[([{"']*/u.exec(token)?.[0] ?? ''
  const start = prefix.length
  let end = token.length
  while (end > start) {
    const char = token[end - 1]
    if (/[.,;:!?"']/u.test(char)) {
      end--
      continue
    }
    const opener = char === ')' ? '(' : char === ']' ? '[' : char === '}' ? '{' : undefined
    if (!opener) break
    const body = token.slice(start, end)
    if (body.split(char).length <= body.split(opener).length) break
    end--
  }
  return { prefix, body: token.slice(start, end), suffix: token.slice(end) }
}

// A path with a space in it, written the two ways a shell would take it: in
// quotes (`'/var/folders/x/Screenshot 2026-09-27 at 22.41.31.png'`) or with its
// spaces escaped (`/Users/dev/My\ File.ts`). Splitting prose on whitespace cuts
// either into pieces that name nothing, so these are found first and kept whole.
// A quoted one starts like a path — `/`, `./`, `../`, `~/` or a drive — and its
// quotes stay outside the link, as text; an escaped one is POSIX only, where a
// backslash before a space is an escape and not a separator.
const SPACED_PATH =
  /(?<=^|[\s([{])(?:(['"])((?:~|\.{1,2})?\/(?:(?!\1)[^\n])*|[A-Za-z]:\\(?:(?!\1)[^\n])*)\1(?=$|[\s)\]},.;:!?])|(?:~|\.{1,2})?\/(?:\\ |\S)*\\ (?:\\ |\S)*)/gu

function unescapeSpaces(path: string): string {
  return path.replace(/\\ /gu, ' ')
}

/** The path a whole inline-code span names when it is one quoted or escaped path. */
function spacedPathIn(text: string): string | null {
  const match = new RegExp(`^${SPACED_PATH.source}$`, 'u').exec(text)
  if (!match) return null
  return match[2] ?? unescapeSpaces(text)
}

type ProsePiece = string | { token: string; label?: string }

// Whether a word of prose could be a link at all. In running text a link is a
// URL (it has a scheme, so a colon) or a path (a slash, or a Windows drive or
// share); `classifyLinkToken` turns every other word down. Most of a reply is
// words like these, and each would otherwise be a link component with its own
// state and effect that renders the word as text.
const MAY_LINK = /[/\\:]/u

export function splitConversationText(text: string): ProsePiece[] {
  const pieces: ProsePiece[] = []
  // Plain text runs join into one string, so a sentence is one text node.
  const push = (piece: ProsePiece) => {
    const last = pieces.length - 1
    if (typeof piece === 'string' && typeof pieces[last] === 'string') pieces[last] += piece
    else pieces.push(piece)
  }
  const words = (chunk: string) => {
    if (!MAY_LINK.test(chunk)) {
      if (chunk) push(chunk)
      return
    }
    for (const token of chunk.split(/(\s+)/)) {
      if (!token) continue
      if (!/\S/.test(token) || !MAY_LINK.test(token)) {
        push(token)
        continue
      }
      const { prefix, body, suffix } = splitProseLinkToken(token)
      if (prefix) push(prefix)
      if (body) push(MAY_LINK.test(body) ? { token: body } : body)
      if (suffix) push(suffix)
    }
  }
  let last = 0
  for (const match of text.matchAll(SPACED_PATH)) {
    words(text.slice(last, match.index))
    const [whole, quote, quoted] = match
    if (quote) {
      push(quote)
      push({ token: quoted })
      push(quote)
    } else {
      const { prefix, body, suffix } = splitProseLinkToken(whole)
      if (prefix) push(prefix)
      push({ token: unescapeSpaces(body), label: body })
      if (suffix) push(suffix)
    }
    last = match.index + whole.length
  }
  words(text.slice(last))
  return pieces
}

export function conversationText(text: string, source: 'text' | 'inlineCode' = 'text'): React.ReactNode {
  if (source === 'inlineCode') {
    // Code is shown as written, and still opens.
    const chat = parseChatLink(text)
    if (chat) return <ChatLinkText link={chat}>{text}</ChatLinkText>
    const artifact = parseArtifactLink(text)
    if (artifact) return <ArtifactLinkText link={artifact}>{text}</ArtifactLinkText>
    const spaced = spacedPathIn(text)
    return spaced ? (
      <ConversationFileLink token={spaced} source={source} label={text} />
    ) : (
      <ConversationFileLink token={text} source={source} />
    )
  }
  return splitConversationText(text).map((piece, index) => {
    if (typeof piece === 'string') return piece
    const artifact = parseArtifactLink(piece.token)
    if (artifact) return <ArtifactLinkText key={index} link={artifact} />
    const chat = parseChatLink(piece.token)
    return chat ? (
      <ChatLinkText key={index} link={chat} />
    ) : (
      <ConversationFileLink key={index} token={piece.token} source={source} label={piece.label} />
    )
  })
}

const renderLink = (href: string, label: React.ReactNode) => {
  const chat = parseChatLink(href)
  if (chat)
    // `<builddog://…>` is a link whose words are its own address.
    return <ChatLinkText link={chat}>{linkWords(label) === href ? undefined : label}</ChatLinkText>
  const artifact = parseArtifactLink(href)
  if (artifact)
    return <ArtifactLinkText link={artifact}>{linkWords(label) === href ? undefined : label}</ArtifactLinkText>
  // A model named for a sub-agent is its name: there is nowhere for a press to lead.
  if (parseModelLink(href)) return <strong>{label}</strong>
  return <ConversationFileLink token={href} source="href" label={label} />
}
// A person's message draws each quote it carries as its chip (chatQuotes.tsx);
// any other link is a link, as in a reply.
const renderUserLink = (href: string, label: React.ReactNode) =>
  parseQuoteHref(href) ? <SentQuoteChip href={href} /> : renderLink(href, label)

// An image in a reply. A file on the chat's machine opens where a file link would — the
// app's own file surface, which shows pictures — so the image and a link to the
// same path beside it do the same thing.
function ConversationMarkdownImage({ src, alt, inLink }: { src: string; alt: string; inLink: boolean }) {
  const context = useContext(LinkContext)
  const reach = useShellReach()
  const { route } = useConversationTransport().environment
  const onOpenFile = (path: string): boolean => {
    const opened = context && chatFileToOpen(path, reach, route)
    if (!opened) return false
    openFileSurface({
      workspaceId: context.workspaceId,
      path: opened,
      name: path.split(/[\\/]/).at(-1) ?? path,
      rootPath: chatFileToOpen(context.cwd, reach, route) || undefined,
    })
    return true
  }
  return <ConversationImage src={src} alt={alt} inLink={inLink} onOpenFile={onOpenFile} />
}
const renderImage = (src: string, alt: string, inLink: boolean) => {
  // Inside a link's label the link is the control, so a video stays its words there.
  const media = inLink ? null : chatMediaSource(src)
  if (media) return <ConversationMedia key={media.path} media={media} alt={alt} />
  return <ConversationMarkdownImage src={src} alt={alt} inLink={inLink} />
}
export function ConversationMarkdown({
  text,
  streaming = false,
  userText = false,
  tone = 'default',
  size = 'reply',
}: {
  text: string
  streaming?: boolean
  // A message the person sent: newlines stay line breaks and HTML stays text.
  userText?: boolean
  // `muted` sets the whole block one ink step down, for text read beside the
  // reply it led to rather than as one — a reasoning trace.
  tone?: 'default' | 'muted'
  // `compact` is the conversation scale one step smaller, for markdown inside a
  // card (a plan, a pending question) whose own title already heads it.
  size?: 'reply' | 'compact'
}) {
  const streamed = useRef(streaming)
  if (streaming) streamed.current = true
  // Show replies: a paragraph at a time holds what is still being written,
  // and draws it all once the message ends.
  const hold = useReplyStreaming() === 'paragraph' && streaming
  // What a person typed shows as they typed it; an agent's reply typesets its
  // math and draws its diagrams. A `$$` or a ```mermaid fence in a message is
  // far more often a question about the syntax than a request to draw it.
  const options = useMemo(
    () => ({
      codeBlock: userText ? ConversationCodeBlock : ConversationReplyCodeBlock,
      math: !userText,
      streaming,
      density: size === 'compact' ? ('chat-compact' as const) : ('chat' as const),
      tone,
      renderText: conversationText,
      renderLink: userText ? renderUserLink : renderLink,
      renderImage,
      ...(userText ? { userText } : { repairFileLinks: true }),
    }),
    [streaming, userText, tone, size],
  )
  // A settled message re-renders with every token of the reply streaming below
  // it; its text has not changed, so neither has its parse.
  const settled = !streamed.current
  const rendered = useMemo(() => (settled ? renderMarkdown(text, options) : null), [settled, text, options])
  return settled ? <>{rendered}</> : <StreamingMarkdown source={text} options={options} hold={hold} />
}
