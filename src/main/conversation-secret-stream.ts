import type { SecretMask } from '../server/agent-secrets/secret-mask'
import type { ConversationEvent } from '../shared/conversation-runtime'

// A chat's events with the values that people gave its agents taken out,
// before anything keeps or sends them (`SecretMask`). Text that streams may cut
// a value in two, so the end of a piece that could be a value's start is held
// back until the next piece says whether it was. Held text goes out ahead of
// whatever follows it, so a chat never loses any and its order stays.

type HeldText = { event: ConversationEvent; text: string }

const isTextDelta = (event: ConversationEvent): boolean =>
  (event.type === 'content_delta' || event.type === 'reasoning_delta') && typeof event.payload?.text === 'string'

/** What a delta says beside its text: two that agree continue one another. */
const runOf = (event: ConversationEvent): string => JSON.stringify([event.type, { ...event.payload, text: '' }])

export class ConversationSecretStream {
  /** The end of each chat's streamed text that waits for its next piece, by transcript. */
  private readonly deltas = new Map<string, HeldText>()
  /** The same for the output that each running tool appends, by transcript and then tool. */
  private readonly outputs = new Map<string, Map<string, string>>()

  constructor(private readonly mask: SecretMask) {}

  /**
   * What to emit in place of `event`, in order; the last one stands for it.
   * Empty when all of its text waits for the next piece.
   */
  take(chat: string, event: ConversationEvent): ConversationEvent[] {
    if (this.mask.empty) return [event]
    const held = this.deltas.get(chat)
    if (isTextDelta(event)) {
      const joins = held !== undefined && runOf(held.event) === runOf(event)
      const before = held && !joins ? [this.release(chat, held)] : []
      const [text, rest] = this.split((joins ? held.text : '') + String(event.payload!.text))
      // Text the event takes back goes with its first piece alone: said again
      // with the held rest, it would take back what the reply has since said.
      const { withdraws, ...plain } = event.payload!
      const kept = withdraws === undefined ? event : { ...event, payload: plain }
      if (rest) this.deltas.set(chat, { event: kept, text: rest })
      else this.deltas.delete(chat)
      if (typeof withdraws === 'string')
        return [...before, { ...event, payload: { ...plain, text, withdraws: this.mask.text(withdraws) } }]
      return text ? [...before, { ...event, payload: { ...event.payload, text } }] : before
    }
    const before = held ? [this.release(chat, held)] : []
    if (event.type === 'turn_completed' || event.type === 'turn_failed' || event.type === 'session_closed')
      this.outputs.delete(chat)
    return [...before, this.mask.deep(event.type === 'tool_output' ? this.output(chat, event) : event)]
  }

  private release(chat: string, held: HeldText): ConversationEvent {
    this.deltas.delete(chat)
    return { ...held.event, payload: { ...held.event.payload, text: held.text } }
  }

  /** `text` masked, as what may go now and what waits. */
  private split(text: string): [now: string, waits: string] {
    const masked = this.mask.text(text)
    const waits = this.mask.undecided(masked)
    return [masked.slice(0, masked.length - waits), masked.slice(masked.length - waits)]
  }

  private output(chat: string, event: ConversationEvent): ConversationEvent {
    const payload = event.payload ?? {}
    const tool = String(payload.toolUseId ?? payload.toolCallId ?? '')
    const from = typeof payload.output === 'string' ? 'output' : 'preview'
    const given = payload[from]
    if (!tool || typeof given !== 'string') return event
    const append = payload.outputMode === 'append'
    const tools = this.outputs.get(chat)
    const text = (append ? (tools?.get(tool) ?? '') : '') + given
    tools?.delete(tool)
    // The last of it: nothing follows that could finish a value.
    if (payload.partial !== true) return { ...event, payload: { ...payload, [from]: text } }
    const [now, waits] = this.split(text)
    // Output sent whole each time is simply cut short: the next one has it all.
    if (append && waits) this.outputs.set(chat, (tools ?? new Map<string, string>()).set(tool, waits))
    return { ...event, payload: { ...payload, [from]: now } }
  }
}
