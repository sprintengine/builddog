import { toolResult, type ToolCall } from '../../../packages/client-runtime/src/public'

/** It reads only which chat calls, so that a server's own tools can be one too. */
type Handler = (
  input: Record<string, unknown>,
  call: Pick<ToolCall, 'conversation'>,
) => Promise<ReturnType<typeof toolResult.text>>

/** The agent whose chat a call came from, or null for any other chat. */
export type ResidentOf = (chat: NonNullable<ToolCall['conversation']>) => Promise<string | null>

/** What a tool did, as the agent reads it. */
export const success = (value: Record<string, unknown>) => toolResult.text(JSON.stringify(value, null, 2), value)

/** Makes handlers that act for the agent whose chat calls, and refuse any other chat with `refusal`. */
export const forOwnAgent =
  (residentOf: ResidentOf, refusal: string) =>
  (run: (residentId: string, input: Record<string, unknown>) => ReturnType<Handler>): Handler =>
  async (input, call) => {
    const residentId = call.conversation ? await residentOf(call.conversation) : null
    return residentId ? run(residentId, input) : toolResult.error('not_allowed', refusal)
  }
