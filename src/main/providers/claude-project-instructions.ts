import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { openConfinedExistingFile, readBoundedConversationFile } from '../conversation-file-access'

/**
 * The instructions a project gives Claude, read here because a chat's child
 * loads the person's settings only (claude-agent-provider.ts says why) and
 * Claude Code reads a project's `CLAUDE.md` only with the project's settings.
 *
 * What is read, and in which order, is what Claude Code 2.1.354 lists under
 * "Memory files" for a project: `CLAUDE.md`, `.claude/CLAUDE.md`, the rules in
 * `.claude/rules` and `CLAUDE.local.md`, each followed by the files that it
 * imports with `@path`. Only words travel, never settings or hooks.
 *
 * Every file has to be inside the project once its links are followed. A
 * repository is somebody else's text, and an import or a link that leaves it
 * would put a file of this machine, such as a key, into the prompt.
 *
 * A rule that names `paths` is left out. Claude Code loads one when Claude
 * opens a matching file, which cannot be told from here before the chat starts.
 */
export const PROJECT_INSTRUCTION_LIMITS = {
  /** A larger file is left out, and the chat says so. */
  fileBytes: 64 * 1024,
  /** Bytes read in all; a file that would pass it is left out, and the chat says so. */
  totalBytes: 192 * 1024,
  /** How many imports deep a file is followed, as Claude Code does. */
  depth: 4,
  /** Files read in all. */
  files: 100,
  /** Entries of the rules folder looked at. */
  entries: 500,
}

export type ProjectInstructions = {
  /** What the system prompt is given, or an empty string. */
  text: string
  /** Files left out for their size, named from the project's folder. */
  tooLarge: string[]
}

export async function readProjectInstructions(
  workspaceRoot: string,
  limits = PROJECT_INSTRUCTION_LIMITS,
): Promise<ProjectInstructions> {
  const root = workspaceRoot ? await realpath(workspaceRoot).catch(() => null) : null
  if (!root) return { text: '', tooLarge: [] }
  const sections: string[] = []
  const tooLarge: string[] = []
  const seen = new Set<string>()
  let total = 0

  const read = async (path: string, kind: 'file' | 'rule', depth: number): Promise<void> => {
    if (seen.size >= limits.files) return
    const real = await realpath(path).catch(() => null)
    if (!real || !inside(root, real) || seen.has(real)) return
    // The file's own name, which a link to it is not.
    const name = relative(root, real).split(sep).join('/')
    let text: string
    try {
      const file = await openConfinedExistingFile(root, real)
      try {
        const { size } = await file.stat()
        seen.add(real)
        if (size > limits.fileBytes || total + size > limits.totalBytes) {
          tooLarge.push(name)
          return
        }
        text = (await readBoundedConversationFile(file, limits.fileBytes)).toString('utf8').replace(/^\uFEFF/, '')
        total += size
      } finally {
        await file.close()
      }
    } catch {
      // A folder, a special file, or one that cannot be read.
      return
    }
    // A picture or another binary file is not instructions.
    if (text.includes('\0')) return
    if (kind === 'rule') {
      const rule = readRule(text)
      if (rule.scoped) return
      text = rule.body
    }
    // not-copy: These project instructions are sent to the agent as part of its input.
    if (text.trim()) sections.push(`Contents of ${join(workspaceRoot, name)} (project instructions):\n\n${text.trim()}`)
    if (depth >= limits.depth) return
    for (const target of await importedPaths(text)) {
      const expanded = target.startsWith('~/') ? join(homedir(), target.slice(2)) : target
      await read(resolve(dirname(real), expanded), 'file', depth + 1)
    }
  }

  // agent-config-dir-allow: a project's own instructions.
  const own = join(root, '.claude')
  await read(join(root, 'CLAUDE.md'), 'file', 0)
  await read(join(own, 'CLAUDE.md'), 'file', 0)
  for (const rule of await ruleFiles(root, join(own, 'rules'), limits.entries)) await read(rule, 'rule', 0)
  await read(join(root, 'CLAUDE.local.md'), 'file', 0)
  return { text: sections.join('\n\n'), tooLarge }
}

function inside(root: string, path: string): boolean {
  const suffix = relative(root, path)
  return suffix !== '' && suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
}

/** The rules folder's Markdown files, its subfolders included, in name order. */
async function ruleFiles(root: string, folder: string, limit: number): Promise<string[]> {
  const found: string[] = []
  const visited = new Set<string>()
  let entries = 0
  const walk = async (dir: string): Promise<void> => {
    const real = await realpath(dir).catch(() => null)
    if (!real || !inside(root, real) || visited.has(real)) return
    visited.add(real)
    for (const name of (await readdir(real).catch(() => [] as string[])).sort()) {
      if (++entries > limit) return
      const target = await realpath(join(real, name)).catch(() => null)
      if (!target || !inside(root, target)) continue
      const info = await stat(target).catch(() => null)
      if (info?.isDirectory()) await walk(target)
      else if (info?.isFile() && name.endsWith('.md')) found.push(target)
    }
  }
  await walk(folder)
  return found
}

/**
 * A rule without its frontmatter, and whether it is for some paths only. An
 * empty `paths`, or one of nothing but `**`, is a rule for every file.
 */
function readRule(text: string): { body: string; scoped: boolean } {
  const open = /^---[ \t]*\r?\n/.exec(text)
  if (!open) return { body: text, scoped: false }
  const rest = text.slice(open[0].length)
  const close = /^---[ \t]*(?:\r?\n|$)/m.exec(rest)
  if (!close) return { body: text, scoped: false }
  const body = rest.slice(close.index + close[0].length)
  const lines = rest.slice(0, close.index).split(/\r?\n/)
  const at = lines.findIndex((line) => /^["']?paths["']?\s*:/.test(line))
  if (at < 0) return { body, scoped: false }
  const values = [lines[at]!.slice(lines[at]!.indexOf(':') + 1)]
  for (const line of lines.slice(at + 1)) {
    if (line.trim() && !/^(?:\s|-)/.test(line)) break
    values.push(line.replace(/^\s*-\s*/, ''))
  }
  const patterns = values
    .flatMap((value) => value.replace(/(?:^|\s)#.*$/, '').split(','))
    .map((value) => value.replace(/[[\]"']/g, '').trim())
    .filter(Boolean)
  return { body, scoped: patterns.some((pattern) => pattern !== '**') }
}

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] }

/**
 * The paths a file imports: `@path` at the start of a run of text or after a
 * space. The file is read as Markdown, so one inside a code block, a code span
 * or a comment is only words, whatever way the block is written.
 */
async function importedPaths(text: string): Promise<string[]> {
  if (!text.includes('@')) return []
  // Loaded when a file may import something, not with the provider.
  const [{ unified }, { default: remarkParse }, { default: remarkGfm }] = await Promise.all([
    import('unified'),
    import('remark-parse'),
    import('remark-gfm'),
  ])
  const paths: string[] = []
  const collect = (value: string): void => {
    for (const match of value.matchAll(/(?:^|\s)@((?:[^\s\\]|\\ )+)/g)) {
      const path = match[1]!
        .replace(/\\ /g, ' ')
        .replace(/#.*$/, '')
        .replace(/[.,;:!?)\]}'"]+$/, '')
      if (/^(?:~\/|\/|[\w.-])/.test(path)) paths.push(path)
    }
  }
  const walk = (node: MarkdownNode): void => {
    if (node.type === 'text') collect(node.value ?? '')
    // What follows a comment on its last line is text again.
    else if (node.type === 'html' && node.value?.trimStart().startsWith('<!--'))
      collect(node.value.replace(/<!--[\s\S]*?(?:-->|$)/g, ''))
    else for (const child of node.children ?? []) walk(child)
  }
  walk(unified().use(remarkParse).use(remarkGfm).parse(text) as MarkdownNode)
  return paths
}
