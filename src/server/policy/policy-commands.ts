import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'

import { copy } from '../../shared/copy'
import { userDataDirName } from '../../shared/data-folder-names'
import { describePolicyIssues, validateManagedPolicy } from '../../shared/policy/policy-validate'
import { runningDataDirHolder, type DataDirHolder } from '../core/data-dir'
import { defaultServerLocations } from '../platform/studio-paths'
import { readLoadedPolicy, type LoadedPolicyRecord } from './machine-policy'
import {
  ManagedPolicyError,
  nodePolicySourceDeps,
  policyFingerprint,
  POLICY_BUNDLE_ID,
  readMachinePolicy,
  stripProfileKeys,
  type MachinePolicy,
  type PolicySourceDeps,
} from './policy-source'
import { policyTemplates } from './policy-templates'

// The server CLI's `policy` commands, for the IT staff who deploy a managed
// policy (docs/managed-policy.md):
//
//   policy check <file>     whether a policy file is valid, and what is wrong with it
//   policy show             the policy that this machine has, and whether the running app loaded it
//   policy templates <dir>  the MDM templates, each with an example of every key
//
// Each answers on stdout, so that its output can be kept, and returns the
// exit code: 0 when all is well and 1 when it is not.

const words = copy.server.policyCommands

/** Where a command writes. */
export type PolicyCommandOutput = { line: (text: string) => void }

/** What `policy check` needs to read a file, so that a test can stand in for the machine. */
export type PolicyCheckDeps = Pick<PolicySourceDeps, 'platform' | 'readText' | 'run'>

function nodeCheckDeps(): PolicyCheckDeps {
  const deps = nodePolicySourceDeps({ packaged: true })
  return { platform: deps.platform, readText: deps.readText, run: deps.run }
}

/**
 * The policy document in a file. A JSON file is read as it is. A macOS
 * profile or property list is converted with plutil, which only macOS has,
 * and a profile gives the payload that it holds for the app's bundle id.
 */
async function readPolicyDocument(
  file: string,
  deps: PolicyCheckDeps,
): Promise<{ ok: true; document: unknown } | { ok: false; message: string }> {
  const lower = file.toLowerCase()
  if (lower.endsWith('.mobileconfig') || lower.endsWith('.plist')) {
    if (deps.platform !== 'darwin') return { ok: false, message: words.profilesNeedMacos }
    const converted = await deps.run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', file])
    if (converted.code !== 0) return { ok: false, message: words.cannotRead(file, converted.stdout.trim()) }
    let parsed: unknown
    try {
      parsed = JSON.parse(converted.stdout)
    } catch (error) {
      return { ok: false, message: words.cannotRead(file, (error as Error).message) }
    }
    if (!lower.endsWith('.mobileconfig')) return { ok: true, document: stripProfileKeys(parsed) }
    const payloads = (parsed as { PayloadContent?: unknown }).PayloadContent
    const ours = Array.isArray(payloads)
      ? payloads.filter(
          (payload): payload is Record<string, unknown> =>
            typeof payload === 'object' &&
            payload !== null &&
            (payload as { PayloadType?: unknown }).PayloadType === POLICY_BUNDLE_ID,
        )
      : []
    if (ours.length !== 1) return { ok: false, message: words.profileNeedsOnePayload(POLICY_BUNDLE_ID, ours.length) }
    return { ok: true, document: stripProfileKeys(ours[0]) }
  }
  let text: string
  try {
    text = await deps.readText(file)
  } catch (error) {
    return { ok: false, message: words.cannotRead(file, (error as Error).message) }
  }
  try {
    return { ok: true, document: JSON.parse(text) as unknown }
  } catch (error) {
    return { ok: false, message: words.notJson(file, (error as Error).message) }
  }
}

/** `policy check <file>`. */
export async function runPolicyCheck(
  file: string,
  output: PolicyCommandOutput,
  deps: PolicyCheckDeps = nodeCheckDeps(),
): Promise<number> {
  const read = await readPolicyDocument(resolve(file), deps)
  if (!read.ok) {
    output.line(read.message)
    return 1
  }
  const checked = validateManagedPolicy(read.document)
  if (!checked.ok) {
    output.line(words.invalid(file, checked.issues.length))
    for (const line of describePolicyIssues(checked.issues)) output.line(`  ${line}`)
    return 1
  }
  output.line(words.valid(file, checked.policy.organization, policyFingerprint(checked.policy)))
  // Only a warning: a policy that is deployed already must keep starting BuildDog.
  const mirror = checked.policy.limits?.feeds?.extensionCatalogue?.url
  if (mirror && new URL(mirror).pathname.toLowerCase().endsWith('.json'))
    output.line(words.catalogueMirrorIsAFile('limits.feeds.extensionCatalogue.url', mirror))
  return 0
}

/**
 * The data folders that a running app on this machine may hold: the
 * desktop app's own, and the one that a server started from a shell uses.
 */
export function defaultPolicyShowDataDirs(
  input: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; home?: string } = {},
): string[] {
  const platform = input.platform ?? process.platform
  const env = input.env ?? process.env
  const home = input.home ?? homedir()
  // not-copy: folder names on disk, which no person reads as words
  const desktop =
    platform === 'darwin'
      ? posix.join(home, 'Library', 'Application Support', userDataDirName(platform))
      : platform === 'win32'
        ? win32.join(env['APPDATA'] ?? win32.join(home, 'AppData', 'Roaming'), userDataDirName(platform))
        : posix.join(env['XDG_CONFIG_HOME'] || posix.join(home, '.config'), userDataDirName(platform))
  return [desktop, defaultServerLocations({ platform, env, home }).dataDir]
}

/** What `policy show` needs from the machine, so that a test can stand in for it. */
export type PolicyShowDeps = {
  readPolicy: () => Promise<MachinePolicy>
  holder: (dataDir: string) => DataDirHolder | null
  loaded: (dataDir: string) => Promise<LoadedPolicyRecord | null>
}

/** `policy show`, for the data folders that a running app may hold. */
export async function runPolicyShow(
  dataDirs: readonly string[],
  output: PolicyCommandOutput,
  deps: PolicyShowDeps,
): Promise<number> {
  let installed: MachinePolicy
  try {
    installed = await deps.readPolicy()
  } catch (error) {
    if (!(error instanceof ManagedPolicyError)) throw error
    output.line(error.message)
    output.line('')
    output.line(words.wouldNotStart)
    return 1
  }
  if (installed.state === 'unmanaged') output.line(words.unmanaged)
  else {
    output.line(words.managedBy(installed.policy.organization))
    output.line(words.source(words.sourceKinds[installed.source.kind], installed.source.location))
    output.line(words.fingerprint(installed.fingerprint))
    output.line('')
    output.line(JSON.stringify(installed.policy, null, 2))
  }
  output.line('')
  const fingerprint = installed.state === 'managed' ? installed.fingerprint : null
  let running = 0
  for (const dataDir of dataDirs) {
    const holder = deps.holder(dataDir)
    if (!holder) continue
    running += 1
    const record = await deps.loaded(dataDir)
    // A record from before the running process started was left by an
    // earlier run, and says nothing about this one.
    const current = record && Date.parse(record.at) >= Date.parse(holder.startedAt) ? record : null
    if (!current) output.line(words.runningUnknown(dataDir, holder.pid))
    else if (current.delivered && current.fingerprint)
      output.line(words.runningDelivered(dataDir, holder.pid, current.fingerprint))
    else if (current.fingerprint === fingerprint) output.line(words.runningSame(dataDir, holder.pid))
    else if (current.fingerprint === null) output.line(words.runningUnmanaged(dataDir, holder.pid))
    else if (fingerprint === null) output.line(words.runningRemoved(dataDir, holder.pid, current.fingerprint))
    else output.line(words.runningDifferent(dataDir, holder.pid, current.fingerprint))
  }
  if (running === 0) output.line(words.notRunning)
  output.line(words.appliesAtStart)
  return 0
}

/** The real machine for `policy show`. */
export function nodePolicyShowDeps(options: { packaged: boolean }): PolicyShowDeps {
  return {
    readPolicy: () => readMachinePolicy(nodePolicySourceDeps(options)),
    holder: (dataDir) => runningDataDirHolder(dataDir),
    loaded: (dataDir) => readLoadedPolicy(dataDir),
  }
}

/** `policy templates <dir>`. */
export async function runPolicyTemplates(dir: string, output: PolicyCommandOutput): Promise<number> {
  const target = resolve(dir)
  for (const [name, content] of Object.entries(policyTemplates())) {
    const path = join(target, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
    output.line(path)
  }
  output.line('')
  output.line(words.templatesWritten(target))
  return 0
}
