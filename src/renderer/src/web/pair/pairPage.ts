import './pairPage.css'
import { browserNameFromUserAgent } from '../../../../shared/browser-name'
import { copy } from '../../../../shared/copy'

// The pairing page (phase 9 spec, 6.2). With a link: spend the code it
// carries for this browser's session, then open the app. The code is in the
// fragment, so it never reached the server with the page; it is removed from
// the address bar and history before anything else, and sent once.
//
// Without one, the browser may ask: it names itself, is shown six digits, and
// waits while the owner types them in BuildDog. The secret it polls with stays
// in this tab's session storage, so a reload keeps waiting on the same
// request.

const status = document.getElementById('pair-status')
const help = document.getElementById('pair-help')
const askForm = document.getElementById('pair-ask') as HTMLFormElement | null
const askButton = document.getElementById('pair-ask-button') as HTMLButtonElement | null
const nameField = document.getElementById('pair-name') as HTMLInputElement | null
const codeSection = document.getElementById('pair-code')
const digits = document.getElementById('pair-digits')
const shownName = document.getElementById('pair-shown-name')
const waitingLine = document.getElementById('pair-waiting')
const timeLeft = document.getElementById('pair-left')
const cancelButton = document.getElementById('pair-cancel')
const words = copy.web.pair.pairPage
const WAITING_KEY = 'builddog-pair-request'
const POLL_MS = 2_000
/** How long a request waits, when the server's own answer does not say. */
const REQUEST_MS = 5 * 60_000

function say(text: string, showHelp: boolean): void {
  if (status) status.textContent = text
  if (help) help.hidden = !showHelp
  if (askForm) askForm.hidden = !showHelp
}

type Answer = { ok: boolean; body: Record<string, unknown>; at: number }

/** The server's own words for a refusal, or ours where it gave none. */
function refusalOf(answer: Answer, fallback: string): string {
  return typeof answer.body.message === 'string' ? answer.body.message : fallback
}

type Waiting = {
  requestId: string
  collect: string
  code: string
  name: string
  /** When the code stops working, on this browser's clock. */
  until: number
}

/** The wait that is on; a cancel ends it, and a poll that answers late is dropped. */
let current: Waiting | null = null

async function post(path: string, body: unknown): Promise<Answer> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  // A proxy answers for a server that is gone: the same as no answer at all.
  if (response.status >= 502) throw new Error(words.buildDogCouldNotBeReached)
  return {
    ok: response.ok,
    body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
    // The server's clock, which its times are on.
    at: Date.parse(response.headers.get('date') ?? '') || Date.now(),
  }
}

function forget(): void {
  current = null
  try {
    window.sessionStorage.removeItem(WAITING_KEY)
  } catch {
    // Nothing kept.
  }
  if (codeSection) codeSection.hidden = true
}

function sayTimeLeft(waiting: Waiting): void {
  if (current !== waiting) return
  const seconds = Math.max(0, Math.ceil((waiting.until - Date.now()) / 1000))
  if (timeLeft) timeLeft.textContent = words.timeLeft(Math.floor(seconds / 60), seconds % 60)
  setTimeout(() => sayTimeLeft(waiting), 1000)
}

function sayWaiting(text: string): void {
  // Set only when it changes: the line is read out.
  if (waitingLine && waitingLine.textContent !== text) waitingLine.textContent = text
}

function wait(waiting: Waiting): void {
  current = waiting
  try {
    window.sessionStorage.setItem(WAITING_KEY, JSON.stringify(waiting))
  } catch {
    // A reload then asks again.
  }
  say(words.typeThisCode, false)
  if (codeSection) codeSection.hidden = false
  if (digits) digits.textContent = `${waiting.code.slice(0, 3)} ${waiting.code.slice(3)}`
  if (shownName) shownName.textContent = waiting.name
  sayWaiting(words.waitingForBuildDogToLet)
  sayTimeLeft(waiting)
  const poll = async () => {
    const answer = await post('./pair/request/collect', {
      requestId: waiting.requestId,
      collect: waiting.collect,
    }).catch(() => null)
    if (current !== waiting) return
    const state = answer?.body.status
    if (state === 'pending' || answer === null) {
      sayWaiting(answer === null ? words.cannotReachTryingAgain : words.waitingForBuildDogToLet)
      setTimeout(() => void poll(), POLL_MS)
      return
    }
    forget()
    if (state === 'approved') {
      say(words.pairedOpeningBuildDog, false)
      window.location.replace('./')
      return
    }
    say(
      state === 'declined' ? words.buildDogDeclinedThisBrowser : refusalOf(answer, words.theRequestExpiredAskAgain),
      true,
    )
  }
  void poll()
}

cancelButton?.addEventListener('click', () => {
  forget()
  say(words.askAndTypeTheCode, true)
  askButton?.focus()
})

askForm?.addEventListener('submit', (event) => {
  event.preventDefault()
  if (askButton) askButton.disabled = true
  const name = nameField?.value.trim() || browserNameFromUserAgent(navigator.userAgent)
  void post('./pair/request', { name })
    .then((answer) => {
      if (
        answer.ok &&
        typeof answer.body.requestId === 'string' &&
        typeof answer.body.collect === 'string' &&
        typeof answer.body.code === 'string'
      ) {
        const lasts = Date.parse(String(answer.body.expiresAt)) - answer.at
        wait({
          requestId: answer.body.requestId,
          collect: answer.body.collect,
          code: answer.body.code,
          name,
          until: Date.now() + (lasts > 0 ? lasts : REQUEST_MS),
        })
        return
      }
      say(refusalOf(answer, words.buildDogDidNotTakeThe), true)
    })
    .catch(() => say(words.buildDogCouldNotBeReached, true))
    .finally(() => {
      if (askButton) askButton.disabled = false
    })
})

function waitingRequest(): Waiting | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(WAITING_KEY) ?? 'null') as Partial<Waiting> | null
    return value &&
      typeof value.requestId === 'string' &&
      typeof value.collect === 'string' &&
      typeof value.code === 'string' &&
      typeof value.name === 'string' &&
      typeof value.until === 'number'
      ? (value as Waiting)
      : null
  } catch {
    return null
  }
}

function followSystemAppearance(): void {
  const light = window.matchMedia?.('(prefers-color-scheme: light)')
  const apply = () => document.documentElement.setAttribute('data-mode', light?.matches ? 'light' : 'dark')
  apply()
  light?.addEventListener('change', apply)
}

async function pair(): Promise<void> {
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code')
  // Gone from the address and from history before the code is used.
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  if (!code) {
    const waiting = waitingRequest()
    if (waiting) wait(waiting)
    else say(words.askAndTypeTheCode, true)
    return
  }
  say(words.pairingThisBrowser, false)
  try {
    const answer = await post('./pair/exchange', { code })
    if (answer.ok && answer.body.ok) {
      say(words.pairedOpeningBuildDog, false)
      window.location.replace('./')
      return
    }
    say(refusalOf(answer, words.thisPairingLinkWasUsed), true)
  } catch {
    say(words.buildDogCouldNotBeReached2, true)
  }
}

followSystemAppearance()
if (nameField) nameField.value = browserNameFromUserAgent(navigator.userAgent)
void pair()
