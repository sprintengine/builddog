// Which update to run for an installed agent CLI on this Mac or Linux machine,
// chosen by where its real file lives. Pure: the caller follows the symlinks
// and says which files exist; this only reads paths.
//
// Two mistakes this replaces. An update used to run the CLI by its bare name
// in a login bash (`bash -lc 'claude' 'update'`), which a person whose PATH
// lives in `~/.zshrc` does not have: "claude: command not found", though
// detection had found `~/.local/bin/claude` a moment before. And a CLI with no
// declared updater fell back to running its install method again (`brew
// install codex`), which fails on a cask that is already there and, when it
// works, installs a second copy that PATH never reaches.
//
// So: the file detection found is the one that is updated, by whatever put it
// there, run as an argument array (never a shell string). When nothing can say
// what put it there, nothing runs; the person gets the command to run
// themselves.
import { foreignPackageManager, npmGlobalPrefix, type CliInstallFs } from './cli-version-advisory'
import type { PluginManifest } from '../shared/plugin-manifest'
import type { CliUpdateCommand } from '../shared/electron-api'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'
import { copy } from '../shared/copy'

/** What put the CLI where it is, as far as its path says. */
export type CliUpdateSource =
  'native' | 'homebrew' | 'npm' | 'pnpm' | 'bun' | 'yarn' | 'volta' | 'mise' | 'cli-updater' | 'unknown'

/**
 * The program an update runs: an absolute file, or a tool to look up on the
 * person's login PATH (`npm`, `pnpm`) when the install itself does not name it.
 */
export type CliUpdateExecutable = { path: string } | { onPath: string }

export type CliUpdatePlan =
  | {
      kind: 'run'
      source: CliUpdateSource
      executable: CliUpdateExecutable
      args: string[]
      /** Variables the updater needs on top of the update's environment (Codex's home). */
      env?: Record<string, string>
      /** What runs, as a person would type it: shown before, beside and after the run. */
      command: string
      /**
       * A subcommand the CLI has to list in its `--help` before this runs. An
       * older Codex has no `update`, and run with one it would start a chat with
       * the word as its prompt.
       */
      requiresSubcommand?: string
      /** The command to offer instead when that subcommand is missing. */
      fallbackCommand?: string
    }
  | {
      kind: 'manual'
      source: CliUpdateSource
      /** The exact command for the person to run, when one can be named. */
      command: string | null
      /** One sentence: why BuildDog does not run it. */
      reason: string
    }

type NativeInstall = {
  /** Whether a path (real or resolved) is this CLI's own installer's layout, and the env its updater needs. */
  match(path: string): { env?: Record<string, string> } | null
  args: string[]
  requiresSubcommand?: string
  /** The vendor's installer, offered when the updater is too old to have `update`. */
  installer?: string
}

// Claude Code's installer keeps each version as a file under
// `~/.local/share/claude/versions/<version>` and points `~/.local/bin/claude`
// at the current one; `claude update` moves that link.
//
// Codex's standalone installer keeps its releases under
// `<CODEX_HOME>/packages/standalone/`. Its `codex update` finds the install
// through CODEX_HOME, so the home the executable lives in is passed to it: a
// person with a custom CODEX_HOME for their chats still updates the copy that
// is on PATH.
const NATIVE_INSTALLS: Readonly<Record<string, NativeInstall>> = {
  'claude-code': {
    match: (path) => (/\/\.local\/share\/claude\/versions\//.test(path) ? {} : null),
    args: ['update'],
  },
  codex: {
    match: (path) => {
      const at = path.indexOf('/packages/standalone/')
      if (at <= 0) return null
      return { env: { CODEX_HOME: path.slice(0, at) } }
    },
    args: ['update'],
    requiresSubcommand: 'update',
    installer: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
}

export type CliUpdatePlanInput = {
  cli: string
  manifest: Pick<PluginManifest, 'binary' | 'displayName' | 'package' | 'update' | 'selfUpdate'>
  /** The file detection found on the login PATH. */
  resolvedPath: string
  /** That file with every symlink followed; null when it could not be followed. */
  realPath: string | null
  fs: Pick<CliInstallFs, 'exists' | 'realPath'>
}

/** A word as a POSIX shell reads it, for the command shown to the person. */
export function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

function commandLine(program: string, args: readonly string[]): string {
  return [program, ...args].map(shellWord).join(' ')
}

export type CliUpdateRunPlan = Extract<CliUpdatePlan, { kind: 'run' }>

function run(
  source: CliUpdateSource,
  executable: CliUpdateExecutable,
  args: string[],
  extra: { env?: Record<string, string>; display?: string } = {},
): CliUpdateRunPlan {
  const program = extra.display ?? ('path' in executable ? executable.path : executable.onPath)
  return {
    kind: 'run',
    source,
    executable,
    args,
    ...(extra.env ? { env: extra.env } : {}),
    command: commandLine(program, args),
  }
}

// A Homebrew keg: `<prefix>/Cellar/<formula>/…` or `<prefix>/Caskroom/<cask>/…`.
const HOMEBREW_KEG = /^(.*)\/(Cellar|Caskroom)\/([^/]+)\//

/**
 * Which update to run for one CLI, in order: a package manager whose own tree
 * the file is in (Volta, pnpm, Bun, Yarn, mise); Homebrew, by the brew whose
 * prefix holds the keg; npm, into the prefix it installed under; the CLI's own
 * installer, by its layout; the updater the manifest declares; else nothing,
 * with the command to run by hand.
 */
export function planCliUpdate(input: CliUpdatePlanInput): CliUpdatePlan {
  const { cli, manifest, resolvedPath, realPath, fs } = input
  const name = manifest.displayName
  const npm = manifest.package?.npm ?? null
  const paths = [realPath, resolvedPath].filter((path): path is string => !!path)

  const manager = foreignPackageManager(resolvedPath, realPath)
  if (manager) return foreignManagerPlan(manager, npm, name)

  // Read before npm: a formula can vendor a Node package inside its keg, and
  // only brew moves what is in a keg.
  const keg = realPath ? HOMEBREW_KEG.exec(realPath) : null
  if (keg) {
    const [, prefix, kind, formula] = keg as unknown as [string, string, string, string]
    const brew = `${prefix}/bin/brew`
    const args = kind === 'Caskroom' ? ['upgrade', '--cask', formula] : ['upgrade', formula]
    if (!fs.exists(brew)) {
      return {
        kind: 'manual',
        source: 'homebrew',
        command: commandLine('brew', args),
        reason: copy.main.cliUpdatePlan.wasInstalledWithHomebrewBut(name, STUDIO_PRODUCT_NAME),
      }
    }
    return run('homebrew', { path: brew }, args, { display: 'brew' })
  }

  const prefix = npm ? npmGlobalPrefix(resolvedPath, npm, fs) : null
  if (npm && prefix) {
    // The npm in the same prefix installed it, and writes back into it.
    const ownNpm = `${prefix}/bin/npm`
    return run(
      'npm',
      fs.exists(ownNpm) ? { path: ownNpm } : { onPath: 'npm' },
      ['install', '-g', '--prefix', prefix, `${npm}@latest`],
      { display: 'npm' },
    )
  }

  const native = NATIVE_INSTALLS[cli]
  if (native) {
    for (const path of paths) {
      const matched = native.match(path)
      if (!matched) continue
      const plan = run('native', { path: resolvedPath }, native.args, {
        ...(matched.env ? { env: matched.env } : {}),
        display: manifest.binary,
      })
      return {
        ...plan,
        ...(native.requiresSubcommand ? { requiresSubcommand: native.requiresSubcommand } : {}),
        ...(native.installer ? { fallbackCommand: native.installer } : {}),
      }
    }
  }

  // The updater the manifest declares: `update` is right for every install of
  // that CLI (Claude Code's own updater hands a package manager's copy to that
  // manager), `selfUpdate` for the vendor-script installs no package manager
  // made, which is what is left once every manager above has said no.
  const declared = manifest.update?.args?.length ? manifest.update : manifest.selfUpdate
  if (declared?.args?.length) {
    return run('cli-updater', { path: resolvedPath }, [...declared.args], { display: manifest.binary })
  }

  return {
    kind: 'manual',
    source: 'unknown',
    command: native?.installer ?? null,
    reason: copy.main.cliUpdatePlan.cannotTellHowAtWas(STUDIO_PRODUCT_NAME, name, resolvedPath),
  }
}

function foreignManagerPlan(manager: string, npm: string | null, name: string): CliUpdatePlan {
  const manual = (source: CliUpdateSource, command: string | null): CliUpdatePlan => ({
    kind: 'manual',
    source,
    command,
    reason: copy.main.cliUpdatePlan.wasInstalledWithUpdateIt(name, manager),
  })
  switch (manager) {
    case 'Volta':
      return npm ? run('volta', { onPath: 'volta' }, ['install', `${npm}@latest`]) : manual('volta', null)
    case 'pnpm':
      return npm ? run('pnpm', { onPath: 'pnpm' }, ['add', '-g', `${npm}@latest`]) : manual('pnpm', null)
    case 'Bun':
      return npm ? run('bun', { onPath: 'bun' }, ['add', '-g', `${npm}@latest`]) : manual('bun', null)
    case 'Yarn':
      return npm ? run('yarn', { onPath: 'yarn' }, ['global', 'add', `${npm}@latest`]) : manual('yarn', null)
    case 'mise':
      // mise names a tool by its backend (`npm:@openai/codex`, `aqua:…`), which
      // its path does not say. Its upgrade of everything outdated is exact.
      // not-copy: a shell command that the person runs as it is.
      return manual('mise', 'mise upgrade')
    default:
      return manual('unknown', null)
  }
}

/** Whether a CLI's `--help` lists a subcommand: a line that starts with it in the commands list. */
export function helpListsSubcommand(help: string, subcommand: string): boolean {
  const escaped = subcommand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\s+${escaped}(?:\\s|,|$)`, 'm').test(help)
}

const COMMAND_KIND: Record<CliUpdateSource, CliUpdateCommand['kind']> = {
  native: 'cli-updater',
  'cli-updater': 'cli-updater',
  homebrew: 'brew',
  npm: 'npm',
  pnpm: 'pnpm',
  bun: 'bun',
  yarn: 'yarn',
  volta: 'volta',
  mise: 'mise',
  unknown: 'manual',
}

/** A plan as the version advisory shows it: the command, and whether it is the person's to run. */
export function updateCommandOfPlan(plan: CliUpdatePlan): CliUpdateCommand | null {
  if (plan.kind === 'run') return { kind: COMMAND_KIND[plan.source], command: plan.command }
  if (!plan.command) return null
  return { kind: plan.source === 'unknown' ? 'manual' : COMMAND_KIND[plan.source], command: plan.command, manual: true }
}

/** The advisory's update command for a CLI on this Mac or Linux machine. */
export function planUpdateCommand(input: {
  cli: string
  manifest: PluginManifest
  resolvedPath: string
  fs: CliInstallFs
}): CliUpdateCommand | null {
  return updateCommandOfPlan(planCliUpdate({ ...input, realPath: input.fs.realPath(input.resolvedPath) }))
}
