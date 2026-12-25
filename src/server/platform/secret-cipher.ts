import { execFileSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname } from 'node:path'

import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// What every secret the server keeps at rest is sealed with: provider API keys,
// the GitHub token, module secrets, the tokens this machine holds for its
// tailnet peers.
//
// In the desktop this is Electron's `safeStorage` (the OS keychain on macOS,
// DPAPI on Windows, the secret service on Linux), byte for byte: the Electron
// implementation seals exactly what the stores sealed before, so every file an
// earlier build wrote still opens. A standalone server has no `safeStorage`; it
// seals with a data key instead (`createDataKeySecretCipher`), handed over by the
// desktop that spawned it or kept in an owner-only key file
// (`createKeyFileSecretCipher`). The two ciphertexts are not interchangeable, so
// moving a desktop's sealed files to a standalone server means opening them in
// the desktop and sealing them again, once.
//
// Every store keeps its rule for a cipher that is not available: nothing is
// written, and a secret set then lasts for the session only.

export type SecretCipher = {
  /**
   * Whether `seal` and `open` work right now. Asked on every use rather than
   * once: Electron on Linux answers false until the app is ready.
   */
  available(): boolean
  /**
   * The key is a file beside the data, which an agent running as the same
   * user can read. Sealing then hides nothing from that agent, so a value
   * that an agent must not be given (server/agent-secrets) stays in memory.
   */
  keyBesideData?: true
  /** Seal a UTF-8 string. Throws when the cipher is not available. */
  seal(plaintext: string): Buffer
  /** Open what `seal` produced. Throws on another key's ciphertext or a damaged one. */
  open(sealed: Buffer): string
  /**
   * The asynchronous forms, for a cipher that answers from another process
   * (the desktop shell's keychain, for the Studio server out of process).
   * Where they exist they are the real ones: the synchronous `open` serves
   * only what was opened ahead of time, and the synchronous `seal` throws.
   * Callers go through `sealSecret` and `openSecret`, which prefer them.
   */
  sealAsync?(plaintext: string): Promise<Buffer>
  openAsync?(sealed: Buffer): Promise<string>
}

/** Seal through the cipher's asynchronous form when it has one. */
export async function sealSecret(cipher: SecretCipher, plaintext: string): Promise<Buffer> {
  return cipher.sealAsync ? cipher.sealAsync(plaintext) : cipher.seal(plaintext)
}

/** Open through the cipher's asynchronous form when it has one. */
export async function openSecret(cipher: SecretCipher, sealed: Buffer): Promise<string> {
  return cipher.openAsync ? cipher.openAsync(sealed) : cipher.open(sealed)
}

const DATA_KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
// Leads every sealed value, so a file sealed some other way (a keychain
// ciphertext copied from the desktop, a truncated write) is refused by name
// rather than decrypted into noise.
const MAGIC = Buffer.from('SESC1', 'ascii')

/** AES-256-GCM under a 32-byte data key. */
export function createDataKeySecretCipher(key: Buffer): SecretCipher {
  // not-copy: A key of the wrong length is refused by name where it is read, so only a programming mistake reaches this.
  if (key.length !== DATA_KEY_BYTES) throw new Error(`A data key is ${DATA_KEY_BYTES} bytes, not ${key.length}.`)
  return {
    available: () => true,
    seal(plaintext) {
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
    },
    open(sealed) {
      const header = MAGIC.length + IV_BYTES + TAG_BYTES
      if (sealed.length < header || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
        // not-copy: The stores that open secrets catch this and treat the secret as missing, so no person reads it.
        throw new Error('This value was not sealed with a BuildDog data key.')
      }
      const iv = sealed.subarray(MAGIC.length, MAGIC.length + IV_BYTES)
      const tag = sealed.subarray(MAGIC.length + IV_BYTES, header)
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(sealed.subarray(header)), decipher.final()]).toString('utf8')
    },
  }
}

/** Whether `sealed` is what a data-key cipher writes (whichever key), rather than another cipher's ciphertext. */
export function isDataKeySealed(sealed: Buffer): boolean {
  return sealed.length >= MAGIC.length && sealed.subarray(0, MAGIC.length).equals(MAGIC)
}

/**
 * A cipher that seals and opens nothing, saying why. For a server whose data
 * directory holds secrets another cipher sealed (the desktop's keychain): every
 * store then treats a secret as session-only, never opens what is on disk and
 * never writes over it with ciphertext the desktop could not open.
 */
export function createUnavailableSecretCipher(reason: string): SecretCipher {
  return {
    available: () => false,
    seal: () => {
      throw new Error(reason)
    },
    open: () => {
      throw new Error(reason)
    },
  }
}

/** How long a key file that could not be loaded is left alone before the next try. */
const FAILED_LOAD_RETRY_MS = 5_000

export type KeyFileSecretCipherOptions = {
  keyPath: string
  /** Makes a new key file the current user's only; defaults to `restrictToOwner`. */
  restrict?: (path: string) => void
  now?: () => number
}

/**
 * A data key kept in `keyPath`, created on first use and readable by the
 * current user only (mode 0600 in a 0700 directory; an owner-only ACL on
 * Windows). Secrets sealed with it are protected by the OS user boundary, the
 * protection the agent CLIs' own login files have on the same host.
 *
 * The key is read lazily and synchronously, because sealing is synchronous
 * (as `safeStorage` is). A key file that cannot be read or created makes the
 * cipher unavailable rather than throwing out of a store, and the failure is
 * remembered for a few seconds, so a store asking `available()` before every
 * seal does not read the disk each time.
 */
export function createKeyFileSecretCipher(options: KeyFileSecretCipherOptions): SecretCipher {
  const now = options.now ?? Date.now
  const restrict = options.restrict ?? restrictToOwner
  let cipher: SecretCipher | null = null
  let failure: { at: number; message: string } | null = null
  const load = (): SecretCipher | null => {
    if (cipher) return cipher
    if (failure && now() - failure.at < FAILED_LOAD_RETRY_MS) return null
    try {
      cipher = createDataKeySecretCipher(readOrCreateKey(options.keyPath, restrict))
      failure = null
    } catch (error) {
      failure = { at: now(), message: errorMessage(error) }
    }
    return cipher
  }
  const required = (): SecretCipher => {
    const loaded = load()
    // not-copy: The stores ask available() before they seal and catch any failure with words of their own, so no person reads this.
    if (!loaded)
      throw new Error(failure?.message ?? `The secret key file ${options.keyPath} cannot be read or created.`)
    return loaded
  }
  return {
    keyBesideData: true,
    available: () => load() !== null,
    seal: (plaintext) => required().seal(plaintext),
    open: (sealed) => required().open(sealed),
  }
}

function readOrCreateKey(keyPath: string, restrict: (path: string) => void): Buffer {
  const existing = readExistingKey(keyPath)
  if (existing) return existing
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 })
  // The key is written whole under a name nobody else reads, made the owner's,
  // and only then linked into place. A link fails if the name exists, so two
  // processes creating a key at once agree on the one that landed first, and
  // a crash part-way never leaves a short key where a reader would find it.
  const temporary = `${keyPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, randomBytes(DATA_KEY_BYTES), { mode: 0o600, flag: 'wx' })
    restrict(temporary)
    try {
      linkSync(temporary, keyPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  } finally {
    rmSync(temporary, { force: true })
  }
  const created = readExistingKey(keyPath)
  // not-copy: The stores that seal secrets catch this failure and answer with words of their own, so no person reads it.
  if (!created) throw new Error(`The secret key file ${keyPath} vanished as it was created.`)
  return created
}

/** The key at `keyPath`, null when there is none, and an error that says how to recover when it is damaged. */
function readExistingKey(keyPath: string): Buffer | null {
  let key: Buffer
  try {
    key = readFileSync(keyPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  if (key.length !== DATA_KEY_BYTES) {
    // Never replaced here: a key is the only way to open what was sealed with
    // it, and deciding that those secrets are lost is the owner's call.
    throw new Error(copy.server.platform.secretCipher.theSecretKeyFileIsDamaged(keyPath, key.length, DATA_KEY_BYTES))
  }
  return key
}

/**
 * Make `path` readable and writable by the current user only. On POSIX the
 * file was created 0600, which the umask can only narrow. On Windows the mode
 * means nothing, so inheritance is cut and the only entry left is the current
 * user's.
 */
export function restrictToOwner(path: string): void {
  if (process.platform !== 'win32') return
  execFileSync('icacls', windowsOwnerOnlyAclArgs(path), { stdio: 'ignore', windowsHide: true })
}

/** The `icacls` arguments that leave `path` with one full-control entry, the current user's. */
export function windowsOwnerOnlyAclArgs(path: string, env: Record<string, string | undefined> = process.env): string[] {
  const user = env.USERNAME?.trim() || userInfo().username
  const domain = env.USERDOMAIN?.trim()
  return [path, '/inheritance:r', '/grant:r', `${domain ? `${domain}\\${user}` : user}:F`]
}
