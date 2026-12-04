// What the Skills pill's card lists: every skill the chat can use, the ones
// used most lately first, then the rest grouped by where each comes from, and
// a search over all of them (owner, 2026-12-03: "Skills must be visible
// without typing /"). Pure and wordless, so the desktop and the phone order and
// group a chat's skills alike, and each says it in its own words.
//
// The skills are the ones the chat's CLI says it runs in the chat's folder
// (the skill rows of its `/` list), which crosses the wire to a paired machine
// and the phone already. A client that knows more about where a skill came
// from (the desktop's own inventory of the skills it installed) says so in
// `from`.

/** A skill as the card reads it: either side's shape will do. */
export type ChatSkill = {
  /** What it is called where it runs: `plugin:name` for one a plugin brings. */
  name: string
  description?: string
  /**
   * Where it comes from, where the name does not say: the name of the source
   * it was installed from. Absent, it is the person's own.
   */
  from?: string
}

/** A heading's kind: one plugin's skills, one source's, or the person's own. */
export type ChatSkillGroupKind = 'plugin' | 'source' | 'own'

export type ChatSkillGroup<Skill extends ChatSkill> = {
  key: string
  kind: ChatSkillGroupKind
  /** The plugin's or the source's name; null for the person's own, which each client words itself. */
  title: string | null
  skills: Skill[]
}

/** One use of a skill on this machine, newest first in the record. */
export type ChatSkillUse = { name: string; at: number }

/** How many uses the record keeps, and how many the card shows as recent. */
export const CHAT_SKILL_USES_KEPT = 30
export const CHAT_SKILLS_RECENT_SHOWN = 6

/**
 * Whether a name the CLI lists is a skill to offer. A name that starts with a
 * dot is a folder the CLI keeps beside its skills (a `.system` or `.trash`
 * folder some CLIs list), never a skill someone would pick.
 */
export function chatSkillOffered(name: string): boolean {
  return name.length > 0 && !name.startsWith('.') && !chatSkillShortName(name).startsWith('.')
}

/** The plugin a `plugin:name` skill comes from, or null for a name without one. */
export function chatSkillPlugin(name: string): string | null {
  const at = name.lastIndexOf(':')
  return at > 0 ? name.slice(0, at) : null
}

/** The name the card shows: without its plugin, which the group's heading names. */
export function chatSkillShortName(name: string): string {
  const at = name.lastIndexOf(':')
  return at > 0 && at < name.length - 1 ? name.slice(at + 1) : name
}

/** The skills whose name or description holds the query, case aside. An empty query keeps them all. */
export function chatSkillsMatching<Skill extends ChatSkill>(skills: readonly Skill[], query: string): Skill[] {
  const needle = query.trim().toLowerCase().replace(/^[/$]/u, '')
  if (!needle) return [...skills]
  return skills.filter(
    (skill) => skill.name.toLowerCase().includes(needle) || (skill.description ?? '').toLowerCase().includes(needle),
  )
}

/**
 * The skills by where they come from: the person's own first, then each
 * source and each plugin by name. Within a group, by the name it shows.
 */
export function groupChatSkills<Skill extends ChatSkill>(skills: readonly Skill[]): ChatSkillGroup<Skill>[] {
  const groups = new Map<string, ChatSkillGroup<Skill>>()
  for (const skill of skills) {
    const plugin = chatSkillPlugin(skill.name)
    const kind: ChatSkillGroupKind = plugin ? 'plugin' : skill.from ? 'source' : 'own'
    const title = plugin ?? skill.from ?? null
    const key = `${kind}:${(title ?? '').toLowerCase()}`
    const group = groups.get(key) ?? { key, kind, title, skills: [] }
    group.skills.push(skill)
    groups.set(key, group)
  }
  const byName = (a: Skill, b: Skill) =>
    chatSkillShortName(a.name).localeCompare(chatSkillShortName(b.name)) || a.name.localeCompare(b.name)
  return [...groups.values()]
    .map((group) => ({ ...group, skills: [...group.skills].sort(byName) }))
    .sort((a, b) => Number(b.kind === 'own') - Number(a.kind === 'own') || (a.title ?? '').localeCompare(b.title ?? ''))
}

/**
 * The record with one more use at its head: a name used again moves to the
 * front rather than appearing twice, and the oldest fall off the end.
 */
export function rememberChatSkillUse(
  uses: readonly ChatSkillUse[],
  name: string,
  at: number,
  kept = CHAT_SKILL_USES_KEPT,
): ChatSkillUse[] {
  return [{ name, at }, ...uses.filter((use) => use.name !== name)].slice(0, kept)
}

/** The record as stored, read defensively: anything that is not a use is dropped. */
export function readChatSkillUses(value: unknown): ChatSkillUse[] {
  if (!Array.isArray(value)) return []
  const uses: ChatSkillUse[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const { name, at } = entry as Record<string, unknown>
    if (typeof name !== 'string' || !name || seen.has(name) || typeof at !== 'number' || !Number.isFinite(at)) continue
    seen.add(name)
    uses.push({ name, at })
  }
  return uses.sort((a, b) => b.at - a.at).slice(0, CHAT_SKILL_USES_KEPT)
}

/** The chat's skills used on this machine, most lately first: only ones the chat still has. */
export function recentChatSkills<Skill extends ChatSkill>(
  skills: readonly Skill[],
  uses: readonly ChatSkillUse[],
  shown = CHAT_SKILLS_RECENT_SHOWN,
): Skill[] {
  const byName = new Map(skills.map((skill) => [skill.name, skill]))
  const recent: Skill[] = []
  for (const use of uses) {
    const skill = byName.get(use.name)
    if (!skill || recent.includes(skill)) continue
    recent.push(skill)
    if (recent.length >= shown) break
  }
  return recent
}

export type ChatSkillsCard<Skill extends ChatSkill> = {
  /** Used lately, as chips at the top. Empty while searching: the groups hold every match. */
  recent: Skill[]
  groups: ChatSkillGroup<Skill>[]
  /** How many skills match, across the groups. */
  matches: number
}

/** What the card shows for a search: the recent ones (with no search), then every match by group. */
export function chatSkillsCard<Skill extends ChatSkill>(
  skills: readonly Skill[],
  uses: readonly ChatSkillUse[],
  query: string,
): ChatSkillsCard<Skill> {
  const matching = chatSkillsMatching(skills, query)
  return {
    recent: query.trim() ? [] : recentChatSkills(skills, uses),
    groups: groupChatSkills(matching),
    matches: matching.length,
  }
}

/** A skill as it is put in a message: its name, and the text its CLI reads for it, where that is not `/name`. */
export type ChatSkillInsert = { name: string; insertText?: string }

/**
 * The draft with a skill put in it at the caret, and where the caret lands.
 * At the message's start it goes in as `/name ` (or its CLI's own text, such
 * as `$name ` for a Codex skill), which the CLI runs as the message's first
 * word. Later in a message it goes in as "the name skill", the phrase every
 * agent follows, since no CLI expands a `/name` there. The `/` menu puts a
 * skill in the same way.
 */
export function insertChatSkill(
  draft: string,
  caret: number,
  skill: ChatSkillInsert,
): { draft: string; caret: number } {
  const at = Math.max(0, Math.min(caret, draft.length))
  const before = draft.slice(0, at)
  const after = draft.slice(at)
  if (!before.trim()) {
    const text = skill.insertText ?? `/${skill.name} `
    const rest = after.replace(/^[ \t]+/u, '')
    return { draft: text + rest, caret: text.length }
  }
  const lead = /\s$/u.test(before) ? '' : ' '
  const body = skill.insertText ?? `the ${skill.name} skill `
  const text = lead + (/^\s/u.test(after) ? body.trimEnd() : body)
  return { draft: before + text + after, caret: at + text.length }
}
