import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import {
  pullRequestNoun,
  type CreatePullRequestState,
  type PullRequestCheckoutPin,
} from '../../../../../shared/git/pull-request-create'
import type { BranchPullRequest } from '../../../../../shared/git/pull-request'
import type { PullRequestForge } from '../../../../../shared/git/pr-url'
import { Field, GhostButton, InlineNotice, LinkButton, PullRequestGlyph, Spinner, LoadingLine } from '../../ui'
import { Input, Textarea } from '../../ui/Input'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../../ui/Modal'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { plainError } from '../../../utils/plainError'
import { reportDone } from '../../../utils/reportFailure'
import type { PullRequestHost } from './pullRequestHost'
import { copy as appCopy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'

// The chat's "Create PR" (owner ruling 2026-10-04), in the same slot on the
// panel's Pull request row as "#123", and never beside it. The slot shows:
//
// - "Open PR #N" while the conversation owns an open (or draft) pull request;
// - "Create PR" when the checkout is ready to propose (`createPullRequestReadiness`:
//   a named branch that is not the default, commits no merged pull request
//   carried, and no open pull request from the branch, whoever opened it).
//   Uncommitted changes do not hide it: only the branch's commits are pushed,
//   and the confirm step says how many changes stay behind;
// - otherwise the conversation's merged pull request, as the sidebar shows it,
//   or nothing.
//
// Pressing it drafts a title and description with the person's own agent CLI
// (Settings → Agents → Text generation), shows them, editable, and creates the
// pull request only on "Create": it is outward-facing, so it is seen before it
// is sent. The app then pushes the branch if its remote is behind and opens
// the pull request itself — `gh pr create` on GitHub, `glab` on GitLab, `tea`
// on Gitea, Forgejo and Codeberg — and records it as this conversation's,
// which flips the slot to "Open PR #N". Where the forge's CLI is missing,
// signed out or fails (and on Bitbucket) it opens the forge's own page with
// the title and description filled in, and the row says why; a description
// the page could not take is put on the clipboard, so nothing written is
// lost. A page the system would not open (Windows refuses a long address) is
// never claimed opened: the title and description go on the clipboard and
// the row says so. Where the CLI probably opened the request but its
// address is not known, the forge's list of requests opens instead, to find
// it in. Every step says where it is, and a failure says why, on the row.
//
// GitLab calls them merge requests, and so does the control on a GitLab
// checkout: "Create MR", "Create a merge request".
//
// Where the work is done is the host's (`pullRequestHost.ts`): this
// computer's server for a chat here, and the server of the machine that holds
// the chat for one anywhere else: a paired desktop, a WSL distribution, an SSH
// machine or a container (owner ruling 2026-10-18). It drafts with its own
// text generation settings and records the pull request itself. Opening a page
// and the clipboard stay here, in front of the person.
//
// The flow belongs to the chat, not the control: the panel unmounts whenever
// it closes or a tool takes the column, and a step in progress or a failure
// nobody has read yet must still be there when it comes back. So the state is
// `useCreatePullRequestFlow`, held by the chat view for as long as the chat is
// open, the dialog is drawn there too, and the control only shows the flow.

/** What the slot needs to draw "Create PR": the panel's row. */
export type CreatePullRequestSlot = {
  /** The chat's flow: its step, its failure, and the way to start it. */
  flow: CreatePullRequestFlow
  /** Whether the checkout reads as ready now; a held failure is dismissed rather than retried when not. */
  ready?: boolean
  /** The forge the checkout's remote is on: GitLab's control says "Create MR". */
  forge?: PullRequestForge | null
}

/** Which control the slot draws. */
export type PullRequestSlotChoice = 'open' | 'create' | 'merged' | null

/** The slot's rule, pure (see the header). */
export function pullRequestSlotChoice(
  pullRequests: readonly BranchPullRequest[],
  createReady: boolean,
): PullRequestSlotChoice {
  if (pullRequests.some((pr) => pr.state === 'open')) return 'open'
  if (createReady) return 'create'
  if (pullRequests.some((pr) => pr.state === 'merged')) return 'merged'
  return null
}

/**
 * Whether the checkout is ready to propose, asked of its host when the chat
 * opens, when `refreshKey` changes (a turn ended, the branch or its changes
 * moved, a pull request moved) and when the window comes back to the front.
 * Null asks nothing and answers nothing.
 */
export function useCreatePullRequestState(
  host: PullRequestHost | null,
  refreshKey: string,
): CreatePullRequestState | null {
  const [state, setState] = useState<CreatePullRequestState | null>(null)
  // Asks overlap (a focus during a turn's end, a `gh` lookup that takes
  // seconds), and only the latest may answer: an earlier one landing last
  // would put back a reading the checkout has since moved on from.
  const latest = useRef(0)
  const ask = useCallback(async () => {
    const asked = ++latest.current
    if (!host) {
      setState(null)
      return
    }
    let next: CreatePullRequestState | null
    try {
      next = await host.state()
    } catch {
      // A shell that cannot answer (the web client has no checkout here) draws no button.
      next = null
    }
    if (asked === latest.current) setState(next)
  }, [host])
  useEffect(() => {
    void ask()
  }, [ask, refreshKey])
  useEffect(() => {
    const onFocus = () => void ask()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [ask])
  return state
}

/** `noted`: the forge's page opened instead of the request being created here, and why. */
type Progress = { step: 'pushing' | 'creating' | 'recording' } | { step: 'failed' | 'noted'; message: string } | null

function stepWords(step: 'pushing' | 'creating' | 'recording', noun: string): string {
  const words = appCopy.panels.agentChat.createPullRequest
  return step === 'pushing' ? words.pushingTheBranch : words.openingThe(noun)
}

/** What the row says when the forge's page opened: why, and where the description went if the page could not take it. */
function pageNote(place: string, reason: string | undefined, descriptionCopied: boolean): string | null {
  const words = appCopy.panels.agentChat.createPullRequest
  const note = reason ? words.pageOpenedInstead(place, reason) : null
  const copied = descriptionCopied ? words.theDescriptionIsOnTheClipboard : null
  if (note && copied) return `${note} ${copied}`
  return note ?? copied
}

/**
 * What the row says when the forge's page would not open: that it did not,
 * where the title and description went instead, and why the page was the
 * way at all. `copiedDescription` says whether the description reached the
 * clipboard with the title, and is null when nothing did (the copy says its
 * own failure).
 */
function unopenedPageNote(place: string, reason: string | undefined, copiedDescription: boolean | null): string {
  const words = appCopy.panels.agentChat.createPullRequest
  const lead =
    copiedDescription === null
      ? words.pageCouldNotBeOpened(place)
      : words.pageCouldNotBeOpenedSoOnTheClipboard(place, copiedDescription)
  return reason ? `${lead} ${reason}` : lead
}

/** What the row says when the request's address is not known and the forge's list of them was to open. */
function listNote(place: string, reason: string, noun: string, opened: boolean): string {
  const words = appCopy.panels.agentChat.createPullRequest
  return opened ? words.listOpenedToLookForIt(reason, place, noun) : words.lookForItInList(reason, place, noun)
}

/**
 * Whether the system opened `url` in the browser. The shell answers
 * `{ ok: false }` when it would not (an address too long for Windows, no
 * handler for it), and a shell with no bridge opens nothing.
 */
async function openedExternally(url: string): Promise<boolean> {
  const open = typeof window === 'undefined' ? undefined : window.api?.openExternal
  if (typeof open !== 'function') return false
  try {
    const result = await open(url)
    return result?.ok !== false
  } catch {
    return false
  }
}

/** One chat's Create PR, wherever its control happens to be drawn. */
export type CreatePullRequestFlow = {
  /** The machine whose checkout the pull request is opened from, and whose record keeps it. */
  host: PullRequestHost
  dialogOpen: boolean
  progress: Progress
  /**
   * It has something of its own to show: the dialog, a step in progress, or a
   * failure. The slot keeps the control while it does, even once the checkout
   * stops reading as ready, which it does the moment the pull request exists: the
   * ask `onSettled` starts would otherwise take a failure to record it off the
   * screen unread.
   */
  held: boolean
  /** What was typed before the dialog last closed or failed, to open on again. Null once it was used. */
  kept: KeptText | null
  openDialog: () => void
  closeDialog: (kept: KeptText | null) => void
  dismiss: () => void
  create: (text: { title: string; body: string }, pin: PullRequestCheckoutPin | null) => void
}

/** A title and description a person has seen, and the branch they are about. */
type KeptText = { title: string; body: string; branch: string | null }

/**
 * The state behind "Create PR", for the chat view to hold while the chat is
 * open. Null with no host. `onSettled`: the flow ended (created, opened a forge
 * page, or failed), so ask again whether the button may show.
 */
export function useCreatePullRequestFlow(
  host: PullRequestHost | null,
  forge: PullRequestForge | null,
  onSettled: () => void,
): CreatePullRequestFlow | null {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [progress, setProgress] = useState<Progress>(null)
  const [kept, setKept] = useState<KeptText | null>(null)
  const noun = pullRequestNoun(forge)

  // The dialog stays open until the request exists, saying which step it is on:
  // a push that is refused leaves the words where they were written. Closed on
  // the way, the row says the rest, and the words are still there to open again.
  // `pin`: the branch and commit the dialog opened on. The push and the
  // creation are refused once the checkout has moved off it.
  const create = useCallback(
    (text: { title: string; body: string }, pin: PullRequestCheckoutPin | null) => {
      if (!host) return
      const run = async () => {
        setKept({ ...text, branch: pin?.branch ?? null })
        setProgress({ step: 'pushing' })
        const pushed = await host.push(pin ?? undefined).catch((error: unknown) => failed(error))
        if (!pushed.ok) {
          setProgress({ step: 'failed', message: pushed.message })
          return
        }
        setProgress({ step: 'creating' })
        const created = await host.create(text, pin ?? undefined).catch((error: unknown) => failed(error))
        if (!created.ok) {
          setProgress({ step: 'failed', message: created.message })
          return
        }
        setDialogOpen(false)
        setKept(null)
        if (created.kind === 'page' || created.kind === 'list' || created.kind === 'existing') {
          // A page: the forge opens it from there, and nothing exists to record
          // yet. A list: the request is probably there, but with no address
          // there is nothing to record either. An existing one: the branch had
          // it already, perhaps a teammate's, so it is shown, not claimed for
          // this chat (whose merge would then settle it).
          const opened = await openedExternally(created.url)
          let note: string | null = null
          if (created.kind === 'existing') {
            if (!opened) note = appCopy.panels.agentChat.createPullRequest.branchAlreadyHasACouldNotBeOpened(noun)
          } else if (created.kind === 'list') {
            note = listNote(created.place, created.reason, noun, opened)
          } else if (opened) {
            const copied =
              created.descriptionLeftOut === true && text.body.trim() !== ''
                ? await copyToClipboardWithToast(text.body, { success: 'silent' })
                : false
            note = pageNote(created.place, created.reason, copied)
          } else {
            // Nothing opened, so nothing was filled in anywhere: everything the
            // person confirmed goes on the clipboard for them to take to the forge.
            const described = text.body.trim() !== ''
            const copied = await copyToClipboardWithToast(described ? `${text.title}\n\n${text.body}` : text.title, {
              success: 'silent',
            })
            note = unopenedPageNote(created.place, created.reason, copied ? described : null)
          }
          setProgress(note ? { step: 'noted', message: note } : null)
          onSettled()
          return
        }
        setProgress({ step: 'recording' })
        const recorded = await host.link(created.url, text.title)
        setProgress(recorded.ok ? null : { step: 'failed', message: recorded.message })
        if (recorded.ok) reportDone(appCopy.panels.agentChat.createPullRequest.isOpen(noun))
        onSettled()
      }
      void run()
    },
    [host, noun, onSettled],
  )

  return useMemo(
    () =>
      host
        ? {
            host,
            dialogOpen,
            progress,
            held: dialogOpen || progress !== null,
            kept,
            openDialog: () => {
              setProgress(null)
              setDialogOpen(true)
            },
            closeDialog: (text) => {
              setKept(text)
              setDialogOpen(false)
            },
            dismiss: () => setProgress(null),
            create,
          }
        : null,
    [host, dialogOpen, progress, kept, create],
  )
}

/** The confirm step, drawn by the chat view: it outlasts anything the panel does underneath it. */
export function CreatePullRequestDialogHost({
  flow,
  forge = null,
}: {
  flow: CreatePullRequestFlow | null
  forge?: PullRequestForge | null
}): React.JSX.Element | null {
  if (!flow?.dialogOpen) return null
  return (
    <CreatePullRequestDialog
      host={flow.host}
      noun={pullRequestNoun(forge)}
      kept={flow.kept}
      progress={flow.progress}
      onClose={flow.closeDialog}
      onCreate={flow.create}
    />
  )
}

/** The "Create PR" button, and the progress and failures it says on the row. */
export function CreatePullRequestControl({ slot }: { slot: CreatePullRequestSlot }): React.JSX.Element {
  const { flow, ready = true, forge = null } = slot
  // While the dialog is open, it says how it is going.
  const progress = flow.dialogOpen ? null : flow.progress
  const noun = pullRequestNoun(forge)
  const busy = progress !== null && progress.step !== 'failed' && progress.step !== 'noted'
  const said = progress?.step === 'failed' || progress?.step === 'noted'
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center justify-end gap-1.5" data-panel-create-pull-request="">
      {progress?.step === 'noted' ? (
        <span
          role="status"
          className="min-w-0 text-right text-meta text-[color:var(--text-muted)]"
          title={progress.message}
          data-create-pull-request-note=""
        >
          {progress.message}
        </span>
      ) : progress?.step === 'failed' ? (
        <span
          role="alert"
          className="min-w-0 text-right text-meta text-[color:var(--tone-error)]"
          title={progress.message}
          data-create-pull-request-error=""
        >
          {progress.message}
        </span>
      ) : busy ? (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 whitespace-nowrap text-meta text-[color:var(--text-subtle)]"
        >
          <Spinner size={12} />
          {stepWords(progress.step, noun)}
        </span>
      ) : null}
      {busy ? null : said && !ready ? (
        <GhostButton
          size="xs"
          tone="subtle"
          // Read: the slot goes back to what the checkout says.
          onClick={flow.dismiss}
          aria-label={
            progress?.step === 'noted'
              ? appCopy.panels.agentChat.createPullRequest.dismissThisNote
              : appCopy.panels.agentChat.createPullRequest.dismissThisCreatePRFailure
          }
          className="shrink-0 whitespace-nowrap"
        >
          {appCopy.panels.agentChat.createPullRequest.dismiss}
        </GhostButton>
      ) : (
        <GhostButton
          size="xs"
          tone="subtle"
          onClick={flow.openDialog}
          data-create-pull-request=""
          aria-label={appCopy.panels.agentChat.createPullRequest.createAFromThisBranch(noun)}
          className="shrink-0 gap-1.5 whitespace-nowrap"
        >
          <PullRequestGlyph state="open" className="icon-xs" />
          {forge === 'gitlab'
            ? appCopy.panels.agentChat.createPullRequest.createMR
            : appCopy.panels.agentChat.createPullRequest.createPR}
        </GhostButton>
      )}
    </span>
  )
}

/**
 * What the confirm step says about work left in the checkout. It never blocks:
 * the push sends the branch's commits and nothing else, so a stray untracked
 * file is no reason to hide Create PR, but the person should not believe their
 * unsaved edits are in the pull request.
 */
export function uncommittedNote(count: number): string {
  return appCopy.panels.agentChat.createPullRequest.uncommittedChangesWontBeIncluded(count)
}

function failed(error: unknown): { ok: false; message: string } {
  return { ok: false, message: errorMessage(error) }
}

/**
 * The confirm step: the drafted title and description, editable, and
 * "Create". Drafting failing is said here, and leaves both fields to write by
 * hand. So is a push or a creation that failed: the words stay as they are.
 */
function CreatePullRequestDialog({
  host,
  noun,
  kept,
  progress,
  onClose,
  onCreate,
}: {
  host: PullRequestHost
  /** "merge request" on GitLab, "pull request" elsewhere. */
  noun: string
  /** What was typed the last time; nothing is drafted over it. */
  kept: KeptText | null
  progress: Progress
  onClose: (kept: KeptText | null) => void
  onCreate: (text: { title: string; body: string }, pin: PullRequestCheckoutPin | null) => void
}): React.JSX.Element {
  const words = appCopy.panels.agentChat.createPullRequest
  const titleId = useId()
  const titleFieldId = useId()
  const bodyFieldId = useId()
  // The words this opened on. Dropped when they are about another branch, or a new draft is asked for.
  const [restored, setRestored] = useState(kept)
  const [title, setTitle] = useState(kept?.title ?? '')
  const [body, setBody] = useState(kept?.body ?? '')
  const [edited, setEdited] = useState(kept !== null)
  const [drafting, setDrafting] = useState(kept === null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const step = progress?.step
  const busy = step === 'pushing' || step === 'creating' || step === 'recording'
  const failure = progress?.step === 'failed' ? progress.message : null
  // The branch and commit the draft is written from, read as the dialog
  // opens: what "Create" confirms, and so all the push and creation may use.
  const pin = useRef<PullRequestCheckoutPin | null>(null)
  const [checkout, setCheckout] = useState<CreatePullRequestState | null>(null)

  const draftAfresh = useCallback(() => {
    setRestored(null)
    setTitle('')
    setBody('')
    setEdited(false)
    setDraftError(null)
    setDrafting(true)
  }, [])

  // Read again after a failure: a checkout that moved on is refused under the
  // old commit for ever, and the line below shows what the next Create sends.
  useEffect(() => {
    let alive = true
    void host
      .state()
      .then((state) => {
        if (!alive) return
        if (state?.branch && state.headSha) pin.current = { branch: state.branch, headSha: state.headSha }
        setCheckout(state)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [host, failure])

  const branch = checkout?.branch ?? null
  useEffect(() => {
    if (restored?.branch && branch && restored.branch !== branch) draftAfresh()
  }, [restored, branch, draftAfresh])

  useEffect(() => {
    if (restored) return
    let alive = true
    // Named, so closing the dialog mid-draft stops the CLI writing it rather
    // than leaving it to run to its deadline for an answer nobody will read.
    const draftId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const started = host.draft(draftId)
    if ('refused' in started) {
      setDrafting(false)
      setDraftError(started.refused)
      return
    }
    let pending = true
    void started.written
      .then((result) => {
        pending = false
        if (!alive) return
        if (result.ok) {
          setTitle((current) => current || result.title)
          setBody((current) => current || result.body)
        } else {
          setDraftError(result.message)
        }
      })
      .catch((error: unknown) => {
        pending = false
        if (alive) setDraftError(words.theDraftCouldNotBe(errorMessage(error)))
      })
      .finally(() => {
        if (alive) setDrafting(false)
      })
    return () => {
      alive = false
      if (pending) void host.cancelDraft(draftId).catch(() => undefined)
    }
    // Drafted once per opening, by the host it opened on, and again when asked.
  }, [host, restored, words])

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault()
    if (!title.trim() || drafting || busy) return
    onCreate({ title: title.trim(), body }, pin.current)
  }
  // Closing keeps what a person typed. A draft nobody touched is written again, from the branch as it is then.
  const close = () => onClose(edited || busy || failure ? { title, body, branch: pin.current?.branch ?? null } : null)

  const uncommitted = checkout?.uncommittedChanges ?? 0
  const base = checkout?.base ?? null
  return (
    <Modal open onClose={close} labelledBy={titleId} size="wide">
      <form onSubmit={submit}>
        <ModalHeader
          title={words.createA(noun)}
          titleId={titleId}
          subtitle={branch && base ? words.branchInto(branch, base, checkout?.commits ?? null) : undefined}
          onClose={close}
        />
        <ModalBody className="flex flex-col gap-3">
          {failure ? (
            <InlineNotice
              tone="error"
              noAction="control-beside"
              title={words.couldNotCreate(noun)}
              hint={plainError(failure).text}
              {...(plainError(failure).detail ? { detail: plainError(failure).detail } : {})}
            />
          ) : null}
          {drafting ? <LoadingLine place="bare" label={words.writingTitleAndDescriptionFrom} /> : null}
          {draftError ? (
            // Nothing has failed that stops anyone: the fields are there to write in.
            <p
              role="status"
              className="text-meta text-[color:var(--text-muted)]"
              data-create-pull-request-draft-note=""
            >
              {draftError}
            </p>
          ) : null}
          {uncommitted > 0 ? (
            <p className="text-meta text-[color:var(--text-muted)]" data-create-pull-request-uncommitted="">
              {uncommittedNote(uncommitted)}
            </p>
          ) : null}
          <Field label={words.title} htmlFor={titleFieldId}>
            <Input
              id={titleFieldId}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                setEdited(true)
              }}
              disabled={drafting || busy}
              maxLength={300}
            />
          </Field>
          <Field label={words.description} htmlFor={bodyFieldId}>
            <Textarea
              id={bodyFieldId}
              value={body}
              onChange={(event) => {
                setBody(event.target.value)
                setEdited(true)
              }}
              disabled={drafting || busy}
              rows={12}
            />
          </Field>
          {restored && !busy ? (
            <LinkButton className="self-start text-meta" onClick={draftAfresh}>
              {words.writeANewDraft}
            </LinkButton>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <ModalButton type="button" onClick={close}>
            {busy ? words.hide : words.cancel}
          </ModalButton>
          <ModalButton
            type="submit"
            variant="primary"
            busy={busy}
            disabled={drafting || !title.trim()}
            title={!drafting && !title.trim() ? words.writeATitleFirst : undefined}
          >
            {busy ? stepWords(step, noun) : words.create}
          </ModalButton>
        </ModalFooter>
      </form>
    </Modal>
  )
}
