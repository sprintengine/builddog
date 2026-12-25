import type {
  StudioCommonErrorCode,
  StudioErrorBody,
  StudioErrorCode,
  StudioGrant,
  StudioMethod,
  StudioRuntimeRefusalCode,
  StudioTopic,
} from '../../../packages/studio-protocol/src/public'
import type { StudioHandlersOf, StudioMethodContract } from '../../../packages/studio-protocol/src/contract'
import { copy } from '../../shared/copy'
import type { StudioPathPurpose, StudioRequestContext } from './studio-rpc-types'
import type { StudioUploadPurpose } from './studio-uploads'

// What the router and its families of methods (`studio-*.ts` here) answer
// with, and how a family reaches the domain that it answers from.

/** The codes a failure below the router is told in: each has one stable sentence. */
export type StableCode =
  | Extract<StudioCommonErrorCode, 'unavailable' | 'invalid_params' | 'command_id_conflict' | 'busy'>
  | StudioRuntimeRefusalCode

/** A refusal with the code it names, so a handler's refusals are checked against its method's. */
export type Refused<C extends StudioErrorCode> = { ok: false; error: StudioErrorBody & { code: C } }
export type Answered<R, C extends StudioErrorCode = 'unavailable'> = { ok: true; result: R } | Refused<C>

/** How a request is answered: what its replies show, and in whose words a failure is told. */
export type Voice = {
  redact<T>(value: T): T
  /** A failure whose code is known here; one with no stable sentence is told as `unavailable`. */
  failed<C extends StableCode>(code: C, detail: string | undefined, context: string): Refused<C | 'unavailable'>
  /** A failure in a code from below, which may be any: told as the stable code it is, else `unavailable`. */
  failedFrom(
    code: string | undefined,
    detail: string | undefined,
    context: string,
    retryAfterMs?: number,
  ): Refused<StableCode>
}

/** Who asked, and how they are answered: what every handler is given beside its params. */
export type StudioAsking = {
  grant: StudioGrant
  context: StudioRequestContext
  voice: Voice
  /** What a mutation was, kept with its receipt; absent for a read. */
  fingerprint: string | undefined
}

/** A family's handlers, one for each method of its map. */
export type FamilyHandlers<Map extends { [M in keyof Map]: StudioMethodContract }> = StudioHandlersOf<Map, StudioAsking>

/** Whether the asker may name this folder for what it does there: any, for an owner; otherwise one Studio knows for it. */
export type MayName = (
  path: string,
  asking: Pick<StudioAsking, 'grant' | 'context'>,
  purpose: StudioPathPurpose,
) => Promise<boolean>

/** The first answer to a method's command id, for every retry of it; new work otherwise. */
export type KeepAnswer = <A extends { ok: boolean; error?: StudioErrorBody }>(
  method: StudioMethod,
  asking: StudioAsking,
  commandId: string,
  work: () => Promise<A>,
) => Promise<A | Refused<'unavailable'>>

/**
 * The bytes of an upload that the asking connection staged for `purpose`,
 * spent by the command. Once it is answered, `settle(true)` lets go of them
 * and `settle(false)` makes the upload one that may be spent again.
 */
export type TakeUpload = (
  asking: StudioAsking,
  uploadId: string,
  commandId: string,
  purpose: StudioUploadPurpose,
) => { ok: true; bytes: Buffer; settle(kept: boolean): void } | Refused<'not_found' | 'invalid_params'>

export const ok = <R>(result: R): { ok: true; result: R } => ({ ok: true, result })

export const refuse = <C extends StudioErrorCode>(code: C, message: string): Refused<C> => ({
  ok: false,
  error: { code, message },
})

/** A refusal from below whose code the protocol already names, carried as it is. */
export const refused = <C extends StudioErrorCode>({
  code,
  message,
  retryAfterMs,
}: {
  code: C
  message: string
  retryAfterMs?: number
}): Refused<C> => ({
  ok: false,
  error: { code, message, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
})

/** A domain's outcome, its value or its refusal, as the method's answer. */
export const outcome = <T, C extends StudioErrorCode>(
  done: { ok: true; value: T } | { ok: false; code: C; message: string },
): Answered<T, C> => (done.ok ? ok(done.value) : refused(done))

/** What a client is told of a method or a topic whose domain this Studio does not have. */
export const notServed = (name: StudioMethod | StudioTopic): string =>
  copy.server.studioRpcRouter.thisBuildDogDoesNotServe(name)
export const unserved = (method: StudioMethod): Refused<'unavailable'> => refuse('unavailable', notServed(method))

/** A folder that the asker may not name, told as one that is not there. */
export const unknownFolder = (): Refused<'not_found'> =>
  refuse('not_found', copy.server.studioRpcRouter.thatFolderIsNotOne)

/** Answer from a domain, or say that this Studio does not have it. */
export async function serve<D, R>(
  method: StudioMethod,
  domain: D | null | undefined,
  work: (domain: D) => R | Promise<R>,
): Promise<Answered<R>> {
  return domain ? ok(await work(domain)) : unserved(method)
}

/**
 * How a family of methods answers from its one domain. `read` and `command`
 * answer with what the work returns; `ask` and `change` with an answer that
 * the work makes itself, which may refuse. `command` and `change` are carried
 * out once per command id. Without the domain, each says that it is not served.
 */
export function familyOf<D>(
  domain: () => D | null | undefined,
  kept: KeepAnswer,
  absent: (method: StudioMethod) => Refused<'unavailable'> = unserved,
) {
  type Work<R> = (domain: D) => R | Promise<R>
  const ask = async <A>(method: StudioMethod, work: Work<A>): Promise<A | Refused<'unavailable'>> => {
    const at = domain()
    return at ? work(at) : absent(method)
  }
  const change = <A extends { ok: boolean; error?: StudioErrorBody }>(
    method: StudioMethod,
    asking: StudioAsking,
    commandId: string,
    work: (domain: D) => Promise<A>,
  ): Promise<A | Refused<'unavailable'>> => ask(method, (at) => kept(method, asking, commandId, () => work(at)))
  return {
    ask,
    change,
    read: <R>(method: StudioMethod, work: Work<R>): Promise<Answered<R>> =>
      ask(method, async (at) => ok(await work(at))),
    command: <R>(method: StudioMethod, asking: StudioAsking, commandId: string, work: Work<R>): Promise<Answered<R>> =>
      change(method, asking, commandId, async (at) => ok(await work(at))),
  }
}
