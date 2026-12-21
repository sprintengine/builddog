import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

// The SHA-256, in hex, of a text encoded as UTF-8: what a write that is
// conditional on a file's text names (`files.writeText`'s `ifTextHash`). It is
// computed with an audited library in plain code rather than with the
// platform's `crypto.subtle`, which a page that is not a secure context (a
// browser tab served over plain http on the tailnet) does not have, so every
// client computes it the same way. The Studio that checks it uses Node's own
// hash, and a test holds the two equal.

/** The SHA-256, in lowercase hex, of `text` encoded as UTF-8. */
export function textHash(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)))
}
