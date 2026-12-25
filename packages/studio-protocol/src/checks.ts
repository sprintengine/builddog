import { studioParams, studioParamsRefused, type StudioParsed } from './contract.js'

// The checks that the method families' validators share. They are this
// package's own: `public.ts` does not export them.

/** An object as it arrived, its members not read yet. */
export type Fields = Record<string, unknown>

/** What a mutation takes: its params, under the client's id for the command. */
export type Commanded<P> = P & { commandId: string }

export function record(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
/** An id: 1 to 200 characters. */
export function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}
/** An id without a NUL. */
export function cleanId(value: unknown): value is string {
  return id(value) && !value.includes('\0')
}
/** Text that may be empty. */
export function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}
/** Text that may be empty, without a NUL. */
export function cleanText(value: unknown, max: number): value is string {
  return text(value, max) && !value.includes('\0')
}
export function boolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}
/** A whole number from 0. */
export function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
/** A git ref, branch, tag or commit: never empty, never read by git as an option. */
export function gitRef(value: unknown): value is string {
  return text(value, 1000) && value.length > 0 && !value.startsWith('-') && !/[\0\n\r]/u.test(value)
}
export function optional<T>(value: unknown, check: (value: unknown) => value is T): boolean {
  return value === undefined || check(value)
}

export const COMMAND_ID = '"commandId" must be a string of 1 to 200 characters.'
export const NAMES_COMMAND = '"commandId" names this command: a string of 1 to 200 characters.'

/** A mutation's validator: its command id first, held to `valid` and refused in `words`, then its params by `read`. */
export function commandedBy(valid: (value: unknown) => value is string, words: string) {
  return <P>(read: (value: Fields) => StudioParsed<P>) =>
    (value: Fields): StudioParsed<Commanded<P>> => {
      if (!valid(value.commandId)) return studioParamsRefused(words)
      const parsed = read(value)
      return parsed.ok ? studioParams({ ...parsed.params, commandId: value.commandId }) : parsed
    }
}

type ChatOwner = { workspaceId: string; agentId: string }

/** A conversation by workspace and agent, or null. */
export function chatOwner(value: unknown): ChatOwner | null {
  if (!record(value) || !id(value.workspaceId) || !id(value.agentId)) return null
  return { workspaceId: value.workspaceId, agentId: value.agentId }
}

/** What a list is asked about: workspaces, conversations, both or neither, at most `max` of each. */
export function chatsTarget(max: number) {
  return (value: Fields): StudioParsed<{ workspaceIds?: string[]; conversations?: ChatOwner[] }> => {
    const target: { workspaceIds?: string[]; conversations?: ChatOwner[] } = {}
    if (value.workspaceIds !== undefined) {
      if (!Array.isArray(value.workspaceIds) || value.workspaceIds.length > max)
        return studioParamsRefused(`"workspaceIds" is a list of at most ${max} workspace ids.`)
      if (!value.workspaceIds.every(id)) return studioParamsRefused('Every entry of "workspaceIds" is a workspace id.')
      target.workspaceIds = [...new Set(value.workspaceIds)]
    }
    if (value.conversations !== undefined) {
      if (!Array.isArray(value.conversations) || value.conversations.length > max)
        return studioParamsRefused(`"conversations" is a list of at most ${max} conversations.`)
      const conversations: ChatOwner[] = []
      for (const entry of value.conversations) {
        const owner = chatOwner(entry)
        if (!owner) return studioParamsRefused('Every entry of "conversations" is { workspaceId, agentId }.')
        conversations.push(owner)
      }
      target.conversations = conversations
    }
    return studioParams(target)
  }
}

type Check = (value: unknown) => boolean
export type Shape = Record<string, readonly [Check, string] | readonly [Check, string, 'optional']>

/** Read an object member by member: each checked, an optional one dropped when absent, anything else dropped. */
export function shaped<P>(shape: Shape): (value: Fields) => StudioParsed<P> {
  return (value) => {
    const out: Fields = {}
    for (const [key, [check, words, optionalMember]] of Object.entries(shape)) {
      const member = value[key]
      if (member === undefined && optionalMember) continue
      if (!check(member)) return studioParamsRefused(words)
      out[key] = Array.isArray(member) ? [...(member as unknown[])] : member
    }
    return studioParams(out as P)
  }
}
