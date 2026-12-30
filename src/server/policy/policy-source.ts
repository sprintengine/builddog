import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, win32 } from 'node:path'
import { userInfo } from 'node:os'

import { windowsPowerShellPath } from '../../main/command-on-path'
import { copy } from '../../shared/copy'
import {
  canonicalPolicyJson,
  describePolicyIssues,
  validateManagedPolicy,
  type PolicyIssue,
} from '../../shared/policy/policy-validate'
import { MANAGED_POLICY_SCHEMA, type ManagedPolicy, type PolicyField } from '../../shared/policy/policy-schema'
import { errorMessage } from '../../shared/errors'
import { isSelfContainedBuild } from '../installed-build'

// Where this machine's managed policy comes from, and reading it.
//
// There is one source on each platform, the one that its management tools
// write to, and only an administrator can write to it:
//
// - macOS: a configuration profile, which the system installs as managed
//   preferences under the app's bundle id. The profile for the whole device
//   wins. A profile installed for the signed-in user is read only when there
//   is none for the device.
// - Windows: the registry key HKLM\SOFTWARE\Policies\BuildDog, which Group
//   Policy and Intune write.
// - Linux: /etc/builddog/policy.json, which must belong to root, must not be
//   writable by anyone else, and must not be a symbolic link.
//
// A machine where none of these exists is unmanaged. A machine where one
// exists but cannot be read, or holds a policy that is not valid, is not
// treated as unmanaged: the app stops and says why (`ManagedPolicyError`),
// because running without the policy that IT deployed is the one outcome
// that the policy exists to prevent.

/** The bundle id that the macOS profile is written for (`build.appId` in package.json). */
export const POLICY_BUNDLE_ID = 'com.sprintengine.studio'
/** The folder where macOS keeps the managed preferences that profiles install. */
// not-copy: a folder on disk, which no person reads as a sentence
export const MAC_MANAGED_PREFERENCES = '/Library/Managed Preferences'
/** The registry key that Group Policy and Intune write. */
export const POLICY_REGISTRY_KEY = 'HKLM\\SOFTWARE\\Policies\\BuildDog'
/** The file that a Linux machine's administrator writes. */
export const POLICY_LINUX_FILE = '/etc/builddog/policy.json'

export type PolicySourceKind = 'macos-profile' | 'windows-registry' | 'linux-file' | 'development-file' | 'delivered'

/** Where a policy was read from. */
export type PolicySource = { kind: PolicySourceKind; location: string }

export type MachinePolicy =
  { state: 'unmanaged' } | { state: 'managed'; policy: ManagedPolicy; source: PolicySource; fingerprint: string }

/** A policy exists but cannot be applied. The app stops rather than run without it. */
export class ManagedPolicyError extends Error {
  readonly location: string
  readonly issues: readonly PolicyIssue[]
  constructor(location: string, issues: readonly PolicyIssue[]) {
    super(copy.server.policy.cannotApply(location, describePolicyIssues(issues)))
    this.name = 'ManagedPolicyError'
    this.location = location
    this.issues = issues
  }
}

type FileFacts = { isFile: boolean; isSymbolicLink: boolean; uid: number; mode: number }

/** What reading a policy needs from the machine, so that a test can stand in for it. */
export type PolicySourceDeps = {
  platform: NodeJS.Platform
  /** The facts about a path without following a link, or null when there is nothing there. */
  inspect: (path: string) => Promise<FileFacts | null>
  readText: (path: string) => Promise<string>
  /** Run a program and give back its exit code and what it printed. */
  run: (file: string, args: readonly string[]) => Promise<{ code: number; stdout: string; stderr?: string }>
  /** The signed-in user's short name, for a macOS profile installed for that user. */
  userName: () => string
  /**
   * A policy file named by `BUILDDOG_POLICY_FILE`, honoured only by a build
   * that is not installed, so that the policy can be tried out while the app
   * is being developed. An installed build ignores the variable, because
   * anyone can set one.
   */
  developmentFile?: string | null
}

/** How long a program may take to read the policy. One that hangs counts as failed, which stops the app and says why. */
const RUN_TIMEOUT_MS = 60_000

export function nodePolicySourceDeps(options: { packaged: boolean; env?: NodeJS.ProcessEnv }): PolicySourceDeps {
  const env = options.env ?? process.env
  // The self-contained server is only ever an installed one, whatever its caller says.
  const installed = options.packaged || isSelfContainedBuild()
  const developmentFile = installed ? null : env['BUILDDOG_POLICY_FILE']?.trim() || null
  return {
    platform: process.platform,
    inspect: async (path) => {
      try {
        const stats = await lstat(path)
        return { isFile: stats.isFile(), isSymbolicLink: stats.isSymbolicLink(), uid: stats.uid, mode: stats.mode }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    readText: (path) => readFile(path, 'utf8'),
    run: (file, args) =>
      new Promise((resolve) => {
        const child = execFile(
          file,
          [...args],
          { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: RUN_TIMEOUT_MS },
          (error, stdout, stderr) => {
            const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
            resolve({ code, stdout: stdout ?? '', stderr: stderr ?? '' })
          },
        )
        // PowerShell can wait for the end of its input before it exits.
        child.stdin?.end()
      }),
    userName: () => {
      try {
        return userInfo().username
      } catch {
        return ''
      }
    },
    developmentFile,
  }
}

/** The fingerprint that `policy show` prints and the logs record: the first 16 hex digits of a SHA-256. */
export function policyFingerprint(policy: ManagedPolicy): string {
  return createHash('sha256').update(canonicalPolicyJson(policy)).digest('hex').slice(0, 16)
}

function refuse(location: string, message: string): never {
  throw new ManagedPolicyError(location, [{ path: '', message }])
}

function managed(policyDocument: unknown, source: PolicySource): MachinePolicy {
  const checked = validateManagedPolicy(policyDocument)
  if (!checked.ok) throw new ManagedPolicyError(source.location, checked.issues)
  return { state: 'managed', policy: checked.policy, source, fingerprint: policyFingerprint(checked.policy) }
}

function parseJson(text: string, location: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    return refuse(location, copy.server.policy.notJson((error as Error).message))
  }
}

/**
 * The policy that the desktop delivered to a server that it started, in the
 * server's bootstrap envelope. It is checked like any other policy, and one
 * that is not valid throws `ManagedPolicyError`, as a broken machine policy
 * does.
 */
export function deliveredPolicy(document: unknown): MachinePolicy {
  return managed(document, { kind: 'delivered', location: copy.server.policy.deliveredLocation })
}

/**
 * Read this machine's policy. Answers `unmanaged` when the machine has none,
 * and throws `ManagedPolicyError` when it has one that cannot be applied.
 */
export async function readMachinePolicy(deps: PolicySourceDeps): Promise<MachinePolicy> {
  if (deps.developmentFile) {
    const location = deps.developmentFile
    let text: string
    try {
      text = await deps.readText(location)
    } catch (error) {
      return refuse(location, copy.server.policy.unreadable((error as Error).message))
    }
    return managed(parseJson(text, location), { kind: 'development-file', location })
  }
  const [read, location] =
    deps.platform === 'darwin'
      ? [readMacProfile, MAC_MANAGED_PREFERENCES]
      : deps.platform === 'win32'
        ? [readWindowsRegistry, POLICY_REGISTRY_KEY]
        : deps.platform === 'linux'
          ? [readLinuxFile, POLICY_LINUX_FILE]
          : [null, '']
  if (!read) return { state: 'unmanaged' }
  try {
    return await read(deps)
  } catch (error) {
    // Anything that goes wrong while the source is looked at, such as a file
    // that cannot be inspected, stops the app as a bad policy does.
    if (error instanceof ManagedPolicyError) throw error
    return refuse(location, copy.server.policy.unreadable(errorMessage(error)))
  }
}

/** Refuse a policy that is not a plain file which root owns and nobody else can change. */
function mustBeRootsFile(facts: FileFacts, location: string): void {
  if (facts.isSymbolicLink || !facts.isFile) refuse(location, copy.server.policy.notAPlainFile)
  if (facts.uid !== 0) refuse(location, copy.server.policy.notOwnedByRoot)
  if ((facts.mode & 0o022) !== 0) refuse(location, copy.server.policy.writableByOthers)
}

// --- macOS ---------------------------------------------------------------

async function readMacProfile(deps: PolicySourceDeps): Promise<MachinePolicy> {
  const root = MAC_MANAGED_PREFERENCES
  const candidates = [`${root}/${POLICY_BUNDLE_ID}.plist`]
  const user = deps.userName()
  if (user && !user.includes('/')) candidates.push(`${root}/${user}/${POLICY_BUNDLE_ID}.plist`)
  for (const location of candidates) {
    const facts = await deps.inspect(location)
    if (!facts) continue
    // The system writes managed preferences as root. A file there that root
    // did not write, or that someone else can change, was not put there by
    // the device's management.
    mustBeRootsFile(facts, location)
    const converted = await deps.run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', location])
    if (converted.code !== 0) refuse(location, copy.server.policy.unreadable(converted.stdout.trim()))
    const document = parseJson(converted.stdout, location)
    return managed(stripProfileKeys(document), { kind: 'macos-profile', location })
  }
  return { state: 'unmanaged' }
}

/**
 * The policy's own keys from a set of managed preferences or a profile's
 * payload. The keys whose names start with `Payload` describe the profile
 * itself (its id, its type and its version), which macOS and the profile
 * carry beside the settings, and no policy key starts that way.
 */
export function stripProfileKeys(document: unknown): unknown {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) return document
  return Object.fromEntries(
    Object.entries(document as Record<string, unknown>).filter(([key]) => !key.startsWith('Payload')),
  )
}

// --- Linux ---------------------------------------------------------------

async function readLinuxFile(deps: PolicySourceDeps): Promise<MachinePolicy> {
  const location = POLICY_LINUX_FILE
  const facts = await deps.inspect(location)
  if (!facts) return { state: 'unmanaged' }
  mustBeRootsFile(facts, location)
  // The folder must be root's too, or someone else could swap the file.
  const folder = await deps.inspect(dirname(location))
  if (!folder || folder.isSymbolicLink || folder.uid !== 0 || (folder.mode & 0o022) !== 0)
    refuse(location, copy.server.policy.folderNotRoots(dirname(location)))
  let text: string
  try {
    text = await deps.readText(location)
  } catch (error) {
    return refuse(location, copy.server.policy.unreadable((error as Error).message))
  }
  return managed(parseJson(text, location), { kind: 'linux-file', location })
}

// --- Windows -------------------------------------------------------------

/** reg.exe by its full path, so that a program of that name in the working folder or on the PATH cannot answer. */
function regExePath(): string {
  // not-copy: a path on disk
  return win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe')
}

/** A line that names the policy's key or a key below it, as both readers print one. */
const POLICY_KEY_LINE = /^HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog(?:\\|$)/iu
/** The default value of a key where none is set, such as `(Default)    REG_SZ    (value not set)`. Windows translates both. */
const UNSET_DEFAULT_LINE = /^ {4}\([^)]+\) {4}REG_SZ {4}\([^)]+\)$/u

/**
 * What a reader's output says of a key that may hold no policy. Group Policy
 * can leave the key behind, with empty keys below it, when a policy is
 * withdrawn.
 *
 * - `empty`: it names at least one key and prints nothing else.
 * - `unset-default`: the only other lines look like a default value that is
 *   not set. Text that someone wrote can look the same.
 * - `values`: anything else, which includes a line that `parseRegQuery` cannot
 *   read. The key then holds a policy, and is checked as one.
 */
function whatKeyHolds(output: string): 'empty' | 'unset-default' | 'values' {
  const lines = output.split(/\r?\n/u).filter((line) => line.trim() !== '')
  const others = lines.filter((line) => !POLICY_KEY_LINE.test(line))
  if (others.length === 0) return lines.length > 0 ? 'empty' : 'values'
  return others.every((line) => UNSET_DEFAULT_LINE.test(line.trimEnd())) ? 'unset-default' : 'values'
}

async function readWindowsRegistry(deps: PolicySourceDeps): Promise<MachinePolicy> {
  const location = POLICY_REGISTRY_KEY
  const queried = await deps.run(regExePath(), ['query', location, '/s', '/reg:64'])
  let output = queried.stdout
  const listsKey = queried.code === 0 && /^HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog/imu.test(output)
  const holds = whatKeyHolds(output)
  if (listsKey && holds === 'empty' && !queried.stderr?.trim()) return { state: 'unmanaged' }
  // PowerShell decides where reg.exe leaves a doubt: it failed, it complained
  // about a key, or it printed a default value that may not be set. It decides
  // for a key with nothing at all in it as well, for which reg.exe prints
  // no line that names the key.
  if (!listsKey || holds !== 'values') {
    // reg.exe exits with 1 when the key does not exist, and also when it
    // fails. The machine is unmanaged only when reg.exe can list the key's
    // parent and the key is not in the list.
    if (queried.code !== 0) {
      const parent = await deps.run(regExePath(), ['query', 'HKLM\\SOFTWARE\\Policies', '/reg:64'])
      const listed = parent.code === 0 && /^HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\/imu.test(parent.stdout)
      if (listed && !/\\Policies\\BuildDog\s*$/imu.test(parent.stdout)) return { state: 'unmanaged' }
    }
    const second = await readRegistryWithPowerShell(deps)
    if (second.state === 'absent') return { state: 'unmanaged' }
    if (second.state === 'failed') return refuse(location, copy.server.policy.unreadable(queried.stdout.trim()))
    output = second.output
    if (whatKeyHolds(output) === 'empty') return { state: 'unmanaged' }
  }
  const tree = parseRegQuery(output, location)
  return managed(registryToPolicy(tree, MANAGED_POLICY_SCHEMA), { kind: 'windows-registry', location })
}

const KEY_ABSENT = 'BUILDDOG-POLICY-KEY-ABSENT'
const OUTPUT_COMPLETE = 'BUILDDOG-POLICY-OUTPUT-COMPLETE'

/**
 * Prints the policy's key as `reg query /s` does, in UTF-8. It opens the
 * 64-bit view by name, as `/reg:64` does. A key that does not exist prints
 * KEY_ABSENT, and any error ends the script before OUTPUT_COMPLETE. It holds
 * no double quotes, which Windows would strip from the command line.
 */
// not-copy-block: a PowerShell script that the shell runs, not words that a person reads
export const READ_POLICY_KEY_SCRIPT = `
$ErrorActionPreference = 'Stop'
$lines = New-Object 'System.Collections.Generic.List[string]'
function Add-PolicyKey($key) {
  $lines.Add($key.Name)
  foreach ($name in $key.GetValueNames()) {
    $value = $key.GetValue($name, $null, 'DoNotExpandEnvironmentNames')
    switch ($key.GetValueKind($name).ToString()) {
      'String' { $type = 'REG_SZ'; $data = $value }
      'ExpandString' { $type = 'REG_EXPAND_SZ'; $data = $value }
      'MultiString' { $type = 'REG_MULTI_SZ'; $data = $value -join '\\0' }
      'DWord' { $type = 'REG_DWORD'; $data = '0x{0:x}' -f $value }
      'QWord' { $type = 'REG_QWORD'; $data = '0x{0:x}' -f $value }
      default { throw 'A value has a type that a policy does not use.' }
    }
    if ($name -eq '') { $name = '(Default)' }
    $lines.Add('    ' + $name + '    ' + $type + '    ' + $data)
  }
  foreach ($child in $key.GetSubKeyNames()) {
    $sub = $key.OpenSubKey($child)
    if ($null -eq $sub) { throw 'A key could not be opened.' }
    Add-PolicyKey $sub
  }
}
$machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', 'Registry64')
$policy = $machine.OpenSubKey('SOFTWARE\\Policies\\BuildDog')
if ($null -eq $policy) { $lines.Add('${KEY_ABSENT}') } else { Add-PolicyKey $policy }
$lines.Add('${OUTPUT_COMPLETE}')
$bytes = [System.Text.Encoding]::UTF8.GetBytes($lines -join [Environment]::NewLine)
$out = [Console]::OpenStandardOutput()
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
`

/**
 * The second way to read the key, for a machine where reg.exe fails. Group
 * Policy can block the registry editing tools for a person, reg.exe among
 * them, and that does not stop other programs from reading the registry.
 */
async function readRegistryWithPowerShell(
  deps: PolicySourceDeps,
): Promise<{ state: 'read'; output: string } | { state: 'absent' } | { state: 'failed' }> {
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', READ_POLICY_KEY_SCRIPT]
  const read = await deps.run(windowsPowerShellPath(), args)
  const lines = read.stdout.trimEnd().split(/\r?\n/u)
  if (read.code !== 0 || lines.pop() !== OUTPUT_COMPLETE) return { state: 'failed' }
  if (lines.length === 1 && lines[0] === KEY_ABSENT) return { state: 'absent' }
  return { state: 'read', output: lines.join('\n') }
}

/** A registry key as `reg query /s` prints it: its values, and its subkeys by name. */
export type RegistryKey = {
  values: Map<string, { type: string; data: string }>
  keys: Map<string, RegistryKey>
  /** A line under the key could not be read as a value, so the key holds something that nobody knows. */
  unreadable?: true
}

function emptyKey(): RegistryKey {
  return { values: new Map(), keys: new Map() }
}

/**
 * Parse what `reg query <key> /s` prints into a tree. Each key starts with
 * its full path on a line of its own, and each value is a line of four
 * spaces, its name, its type and its data, separated by four spaces.
 */
export function parseRegQuery(output: string, rootPath: string): RegistryKey {
  const root = emptyKey()
  const rootLower = rootPath.toLowerCase().replace(/^hklm\\/u, 'hkey_local_machine\\')
  let current: RegistryKey | null = null
  for (const raw of output.split(/\r?\n/u)) {
    const line = raw.replace(/\s+$/u, '')
    if (!line) continue
    if (!line.startsWith(' ')) {
      const path = line.toLowerCase()
      if (!path.startsWith(rootLower)) {
        current = null
        continue
      }
      const rest = line.slice(rootLower.length).replace(/^\\/u, '')
      let walked: RegistryKey = root
      for (const part of rest ? rest.split('\\') : []) {
        let next: RegistryKey | undefined = walked.keys.get(part)
        if (!next) {
          next = emptyKey()
          walked.keys.set(part, next)
        }
        walked = next
      }
      current = walked
      continue
    }
    const match = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/u.exec(line)
    if (!current) continue
    if (!match) {
      current.unreadable = true
      continue
    }
    current.values.set(match[1]!, { type: match[2]!, data: match[3] ?? '' })
  }
  return root
}

/**
 * Whether a key holds no value anywhere. Group Policy leaves such a key behind
 * when one entry of a policy is withdrawn, and it says nothing.
 */
function isEmptyKey(key: RegistryKey): boolean {
  return key.values.size === 0 && !key.unreadable && [...key.keys.values()].every(isEmptyKey)
}

/**
 * Turn a registry key into a policy document, by the schema. An object is a
 * subkey and a leaf is a value. A number is a REG_DWORD, which also carries a
 * true or false as 1 or 0. A list is a REG_MULTI_SZ, or a subkey with one
 * value for each entry (how an ADMX list writes one). A value of a type
 * that the schema does not expect is passed on as text, so that the check
 * that follows names it. A key that holds no value anywhere is left out, or an
 * allow list that was withdrawn would allow nothing.
 */
export function registryToPolicy(key: RegistryKey, field: PolicyField): unknown {
  if (field.kind !== 'object' && field.kind !== 'record' && field.kind !== 'map') return undefined
  const document: Record<string, unknown> = {}
  for (const [name, value] of key.values) {
    const child = childField(field, name)
    document[name] = child ? registryValue(value, child) : value.data
  }
  for (const [name, sub] of key.keys) {
    if (isEmptyKey(sub)) continue
    const child = childField(field, name)
    if (child?.kind === 'list') document[name] = listFromKey(sub)
    else document[name] = registryToPolicy(sub, child ?? { kind: 'object', doc: '', fields: {} })
  }
  return document
}

function childField(field: PolicyField, name: string): PolicyField | undefined {
  if (field.kind === 'object') return field.fields[name]
  if (field.kind === 'record') return field.of
  if (field.kind === 'map') return { kind: 'string', doc: '' }
  return undefined
}

function registryValue(value: { type: string; data: string }, field: PolicyField): unknown {
  if (value.type === 'REG_DWORD' || value.type === 'REG_QWORD') {
    const number = Number.parseInt(value.data, value.data.startsWith('0x') ? 16 : 10)
    if (field.kind === 'boolean' && (number === 0 || number === 1)) return number === 1
    return number
  }
  if (value.type === 'REG_MULTI_SZ') return value.data.split('\\0').filter((entry) => entry.length > 0)
  if (field.kind === 'boolean' && (value.data === 'true' || value.data === 'false')) return value.data === 'true'
  if (field.kind === 'integer' && /^\d+$/u.test(value.data)) return Number(value.data)
  return value.data
}

/**
 * The entries of a list's subkey: the values named 1, 2 and so on in that
 * order, and then any others. The first ADMX template left Windows to name
 * each value after its own entry, and policies made with it are still
 * deployed. The key's own default value, which reg.exe prints in parentheses,
 * is not an entry. A line that could not be read becomes a blank entry, which
 * the check refuses.
 */
function listFromKey(key: RegistryKey): string[] {
  const place = (name: string): number => (/^\d+$/u.test(name) ? Number(name) : Infinity)
  const entries = [...key.values.entries()]
    .filter(([name]) => !/^\(.*\)$/u.test(name))
    .sort(([a], [b]) => (place(a) === place(b) ? 0 : place(a) - place(b)))
    .map(([, value]) => value.data)
  return key.unreadable ? [...entries, ''] : entries
}
