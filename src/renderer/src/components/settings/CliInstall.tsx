import React, { useEffect, useRef, useState } from 'react'

import { agentSignInName } from '../../../../../packages/client-runtime/src/public'
import type { CliInstallMethodInfo } from '../../../../shared/electron-api'
import { LOCAL_HOST_ID, type ExecutionHostId } from '../../../../shared/execution-host'
import { copy } from '../../../../shared/copy'
import { readWindowAgentSignIns } from '../../studio/agentSetupImport'
import { plainError } from '../../utils/plainError'
import { prefersReducedMotion } from '../panels/agentChat/reducedMotion'
import { plainReason } from '../../utils/reportFailure'
import { tellingFailureLine } from '../../../../shared/cli-update-failure'
import { useAnsiPlainText } from '../../hooks/useAnsiPlainText'
import { GhostButton, InlineNotice, LifecycleGlyph, LinkButton, OutlineButton, PrimaryButton, Spinner } from '../ui'
import { RadioGroup } from '../ui/RadioGroup'
import { PasteCode, useAgentSignIns } from './agentSignIns'
import { LogDetails, RunYourself, useLatestOutputLine } from './cliRunParts'
import {
  cliInstalls,
  installerName,
  preferredMethod,
  sentenceCase,
  useCliInstalls,
  type CliInstaller,
  type CliInstallRun,
  type CliInstallWhy,
} from './cliInstalls'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// An agent CLI's install, as every list of agents draws it: Settings ▸ Agents,
// the first-run card and first-run setup's agents step. The list keeps its own
// row, and takes four pieces from here:
//
// - `CliInstallButton`: the row's one button, Install or, while one runs, Cancel.
// - `cliInstallLine`: the row's own line while an install runs or has failed.
// - `CliInstallStatus`: under the row, always in sight. What the installer says
//   now, why it failed and what to do about it, or that the agent is ready.
// - `CliInstallOptions`: which installer to use, and the command that it runs.
//   A list puts it behind the row's own disclosure.

const words = copy.settings.cliInstall

/** How long an installer may be silent before the row says that this can happen. */
const QUIET_MS = 45_000
/** How long a row says that its agent has just been installed. */
const FRESH_MS = 10 * 60_000

type ForCli = { cli: string; hostId?: ExecutionHostId }

/**
 * The install that a row draws: the one that this window started, unless it
 * failed and the agent has been found here since, put there some other way.
 */
export function shownInstall(run: CliInstallRun | undefined, found: boolean): CliInstallRun | undefined {
  return run?.status === 'failed' && found && run.why !== 'does_not_start' ? undefined : run
}

/** The row's line for an install, or null when the row's own line stands. */
export function cliInstallLine(run: CliInstallRun | undefined): string | null {
  if (run?.status === 'failed') return words.didNotInstall
  if (run?.status !== 'installing') return null
  return run.installer ? words.installingWith(run.installer.name) : words.installing
}

/** The row's button: Install, or Cancel while an install runs. Nothing once a failure offers its own. */
export function CliInstallButton({
  cli,
  name,
  hostId = LOCAL_HOST_ID,
  lead = false,
}: ForCli & {
  name: string
  /** Drawn filled, for the one agent that a list recommends. */
  lead?: boolean
}) {
  const installs = useCliInstalls()
  const refused = useInstallsRefusal()
  const run = installs.get(cli, hostId)
  // The page that lists the agents says why, once for all of them.
  if (refused) return null
  if (run?.status === 'installing') {
    return (
      <GhostButton
        size="xs"
        busy={run.stopping}
        aria-label={words.cancelName(name)}
        onClick={() => void installs.cancel(cli, hostId)}
      >
        {run.stopping ? words.stopping : words.cancel}
      </GhostButton>
    )
  }
  if (run?.status === 'failed') return null
  const Button = lead ? PrimaryButton : OutlineButton
  return (
    <Button size="xs" aria-label={words.installName(name)} onClick={() => void installs.install(cli, { hostId })}>
      {words.install}
    </Button>
  )
}

/**
 * How an install goes and how it ended, under its row. Nothing before one
 * starts. `offerSignIn` adds the next step to an agent that was just installed;
 * first-run setup leaves it out, because its next step is that one.
 */
export function CliInstallStatus({
  cli,
  name,
  hostId = LOCAL_HOST_ID,
  offerSignIn = false,
}: ForCli & { name: string; offerSignIn?: boolean }) {
  const run = useCliInstalls().get(cli, hostId)
  // The reason and its buttons open under the row, which in a small window or
  // a long list is under the fold. They come into view as the install fails,
  // and not when a page opens on a failure from before.
  const failure = useRef<HTMLDivElement>(null)
  const status = run?.status
  const before = useRef(status)
  useEffect(() => {
    const failedNow = before.current === 'installing' && status === 'failed'
    before.current = status
    if (failedNow)
      failure.current?.scrollIntoView?.({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [status])
  if (run?.status === 'installing') return <Installing name={name} run={run} />
  if (run?.status === 'failed')
    return (
      <div ref={failure} className="install-failure">
        <Failed cli={cli} name={name} hostId={hostId} run={run} />
      </div>
    )
  if (run?.status === 'installed' && offerSignIn && Date.now() - run.finishedAt < FRESH_MS)
    return <Ready cli={cli} name={name} run={run} hostId={hostId} />
  return null
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

/** How long something has taken, as a person says it: 12s, 1m 05s. */
function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? words.seconds(seconds) : words.minutes(Math.floor(seconds / 60), seconds % 60)
}

function Installing({ name, run }: { name: string; run: Extract<CliInstallRun, { status: 'installing' }> }) {
  const now = useNow(1000)
  const plainLog = useAnsiPlainText(run.log)
  const said = useLatestOutputLine(run.log)
  // The first line is the command itself, which says nothing about how it goes.
  const line = said && !said.startsWith('$ ') ? said : null
  const waiting = run.installer ? words.downloading : words.starting
  return (
    <div className="install-status space-y-1.5">
      <div className="flex min-w-0 items-center gap-2 text-meta text-[color:var(--text-muted)]">
        <Spinner className="icon-sm shrink-0" />
        <span
          // Read once as it starts, not at every line that the installer prints.
          aria-label={words.progress(name)}
          title={line ?? undefined}
          className={`min-w-0 flex-1 truncate ${line ? 'font-mono' : ''}`}
        >
          {line ?? waiting}
        </span>
        <span className="shrink-0 tabular-nums text-[color:var(--text-subtle)]">{elapsed(now - run.startedAt)}</span>
      </div>
      {run.insteadOf ? <p className="text-meta text-[color:var(--text-muted)]">{run.insteadOf}</p> : null}
      {now - run.lastOutputAt > QUIET_MS ? (
        <p role="status" className="text-meta text-[color:var(--text-muted)]">
          {words.quiet}
        </p>
      ) : null}
      <LogDetails label={words.progress(name)} text={plainLog} summary={words.showOutput} />
    </div>
  )
}

// What another try with the same installer can fix by itself, or once the
// person has done what the sentence asks. For the rest, the other installer is
// the better next step, so its button leads.
const WORTH_REPEATING: ReadonlySet<CliInstallWhy> = new Set([
  'no_connection',
  'certificate',
  'disk_full',
  'timed_out',
  'could_not_look',
  'no_answer',
])

function Failed({
  cli,
  name,
  hostId,
  run,
}: Required<ForCli> & { name: string; run: Extract<CliInstallRun, { status: 'failed' }> }) {
  const installs = useCliInstalls()
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState<string | null>(null)
  const plainLog = useAnsiPlainText(run.log)
  // The installer's own last words, where no reason was recognised in them.
  const itSaid =
    (run.why === 'failed' && !run.detail) || run.why === 'does_not_start' ? tellingFailureLine(run.log) : null
  const why = run.detail ?? words.why[run.why]
  const start = (installer: CliInstaller | null) => {
    if (installer) installs.choose(cli, installer.id, hostId)
    void installs.install(cli, { hostId })
  }
  const other = run.others[0]
  const again = run.why === 'no_installer' ? null : { label: words.tryAgain, installer: run.installer }
  const next = other ? { label: words.tryWith(other.name), installer: other } : null
  // A failure with its own sentence, such as an update that is still running, is not about the installer.
  const repeat = WORTH_REPEATING.has(run.why) || (run.why === 'failed' && run.detail !== null)
  const offers = (repeat ? [again, next] : [next, again]).filter((offer) => offer !== null)
  const check = async () => {
    setChecking(true)
    setChecked(null)
    const answer = await installs.check(cli, hostId)
    setChecking(false)
    if (answer.found === 'nothing') setChecked(words.stillNotFound)
    if (answer.found === 'does_not_start') setChecked(words.stillDoesNotStart)
    if (answer.found === 'could_not_look')
      setChecked(words.couldNotCheck(plainReason(words.couldNotCheck('').trim(), answer.reason)))
  }
  return (
    <InlineNotice
      tone="error"
      className="install-status"
      title={words.failed(name)}
      hint={
        <>
          {why}
          {itSaid ? <> {words.itSaid(itSaid)}</> : null}
        </>
      }
      {...(plainLog.trim() ? { detail: plainLog } : {})}
      action={
        <>
          {offers.map((offer, index) => {
            const Button = index === 0 ? PrimaryButton : OutlineButton
            return (
              <Button key={offer.label} size="xs" onClick={() => start(offer.installer)}>
                {offer.label}
              </Button>
            )
          })}
          <GhostButton size="xs" busy={checking} onClick={() => void check()}>
            {words.checkAgain}
          </GhostButton>
        </>
      }
    >
      {run.installer ? (
        <div className="space-y-1">
          <p className="text-meta text-[color:var(--text-muted)]">{words.runItYourself}</p>
          <RunYourself command={run.installer.command} label={words.copyCommand(name)} />
        </div>
      ) : null}
      {checked ? <p className="text-meta text-[color:var(--text-muted)]">{checked}</p> : null}
    </InlineNotice>
  )
}

/** An agent that was just installed, with its sign-in, which is what it needs next. */
function Ready({
  cli,
  name,
  hostId,
  run,
}: Required<ForCli> & { name: string; run: Extract<CliInstallRun, { status: 'installed' }> }) {
  const { version, signedIn } = run
  const here = hostId === LOCAL_HOST_ID
  const signIns = useAgentSignIns(() => cliInstalls.signedIn(cli, hostId))
  // An agent that is installed again may still be signed in from before.
  useEffect(() => {
    if (!here || signedIn) return
    readWindowAgentSignIns().then(
      (known) => {
        if (known[cli]) cliInstalls.signedIn(cli, hostId)
      },
      // Not known, so the row offers the sign-in.
      () => undefined,
    )
  }, [cli, hostId, here, signedIn])
  const flow = signIns.flows[cli]
  const signInWords = copy.setup.signIn
  // The sign-in runs on this computer, so a WSL machine's agent is signed in to from a chat there.
  const canSignIn = here && agentSignInName(cli) !== null && !signedIn
  return (
    <div className="install-status flex flex-wrap items-center gap-x-2 gap-y-1.5 text-meta text-[color:var(--text-muted)]">
      <LifecycleGlyph state="done" live={false} />
      <span role="status" className="min-w-0 flex-1 basis-40">
        {signedIn ? words.signedIn(name) : words.ready(name, version && shortVersion(version))}
        {canSignIn && !flow ? ` ${words.signInNext}` : null}
        {flow?.kind === 'starting' ? ` ${signInWords.startingSignIn}` : null}
        {flow?.kind === 'failed' ? ` ${signInWords.signInFailed(plainError(flow.message).text)}` : null}
        {flow?.kind === 'waiting' && flow.paste
          ? ` ${flow.pasted ? signInWords.checkingCode : signInWords.pasteCode}`
          : null}
        {flow?.kind === 'waiting' && !flow.paste ? (
          flow.code ? (
            <>
              {' '}
              {signInWords.typeCode} <strong>{flow.code}</strong>
            </>
          ) : (
            ` ${signInWords.finishInBrowser}`
          )
        ) : null}
      </span>
      {flow?.kind === 'waiting' ? (
        <>
          {flow.paste && !flow.pasted ? <PasteCode onCode={(code) => void signIns.paste(cli, flow.id, code)} /> : null}
          <OutlineButton size="xs" onClick={() => void window.api?.openExternal?.(flow.url)}>
            {signInWords.openPage}
          </OutlineButton>
          <GhostButton size="xs" onClick={() => signIns.cancel(cli)}>
            {words.cancel}
          </GhostButton>
        </>
      ) : canSignIn ? (
        <OutlineButton
          size="xs"
          busy={flow?.kind === 'starting'}
          aria-label={words.signInName(name)}
          onClick={() => void signIns.signIn(cli)}
        >
          {flow?.kind === 'failed' ? words.tryAgain : words.signIn}
        </OutlineButton>
      ) : null}
    </div>
  )
}

/**
 * The version number in what a CLI prints for its version, such as
 * `codex-cli 0.61.0` or `2.4.1 (Claude Code)`, or the whole of it when no
 * number can be found.
 */
export function shortVersion(printed: string): string {
  return /\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?/u.exec(printed)?.[0] ?? printed.trim()
}

/** Which installer to use, and the command that it runs. The row's Install uses what is picked here. */
export function CliInstallOptions({
  cli,
  name,
  binary,
  hostId = LOCAL_HOST_ID,
}: ForCli & { name: string; binary: string }) {
  const installs = useCliInstalls()
  const [looked, setLooked] = useState<{ methods: CliInstallMethodInfo[] } | { error: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { methods: look } = installs
  const refused = useInstallsRefusal()
  useEffect(() => {
    let alive = true
    setLooked(null)
    look(cli, hostId).then(
      (methods) => alive && setLooked({ methods }),
      (error: unknown) => alive && setLooked({ error: plainReason(words.couldNotLook(''), error) }),
    )
    return () => {
      alive = false
    }
  }, [look, cli, hostId, attempt])

  if (refused) return <p className="text-meta text-[color:var(--text-muted)]">{refused}</p>
  if (!looked) return <p className="text-meta text-[color:var(--text-muted)]">{words.looking}</p>
  if ('error' in looked) {
    return (
      <p role="alert" className="text-meta text-[color:var(--text-muted)]">
        {words.couldNotLook(looked.error)}{' '}
        <LinkButton onClick={() => setAttempt((count) => count + 1)}>{words.tryAgain}</LinkButton>
      </p>
    )
  }
  const { methods } = looked
  if (methods.length === 0) {
    return <p className="text-meta text-[color:var(--text-muted)]">{words.noInstaller(binary)}</p>
  }
  const running = installs.get(cli, hostId)?.status === 'installing'
  const chosen = methods.find((method) => method.id === installs.chosen(cli, hostId) && method.available)
  const picked = chosen ?? preferredMethod(methods) ?? methods[0]!
  return (
    <div className="space-y-2">
      <RadioGroup
        ariaLabel={words.whichInstaller(name)}
        disabled={running}
        value={picked.id}
        onChange={(id) => installs.choose(cli, id, hostId)}
        options={methods.map((method) => {
          const label = sentenceCase(installerName(method))
          return {
            value: method.id,
            label: method.recommended && methods.length > 1 ? words.recommended(label) : label,
            disabled: !method.available,
            ...(method.available ? {} : { description: method.needs ? words.needs(method.needs) : words.cannotRun }),
          }
        })}
      />
      <div className="space-y-1 px-2">
        <p className="text-meta text-[color:var(--text-muted)]">{words.commandToRun}</p>
        <RunYourself command={picked.commandPreview} label={words.copyCommand(name)} />
      </div>
    </div>
  )
}
