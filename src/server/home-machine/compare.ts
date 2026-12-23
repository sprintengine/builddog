// The rule of the home machine (docs/design/home-machine.md), for one item on
// one desktop. A desktop that is not the home machine compares its own
// checksum and the home machine's with the two that they last agreed on. Null
// stands for an item that is not there, so a delete travels as a change does.

/** The checksum of an item on one machine, or null when that machine has none. */
export type Checksum = string | null

/**
 * What a desktop and the home machine last agreed on for an item: the checksum
 * that each of them read it back with. The two are nearly always the same.
 * They differ for a file that a machine writes in its own way, such as a
 * settings file that this machine has parts of its own in.
 */
export type Base = { own: Checksum; home: Checksum }

/** The base of an item that the two never agreed on. */
export const NO_BASE: Base = { own: null, home: null }

export type Step =
  /** There is nothing to do but to remember the two checksums. */
  | 'same'
  /** Only the home machine changed it. */
  | 'take'
  /** Only this desktop changed it. */
  | 'send'
  /** Both changed it. The home machine wins, and this desktop keeps a backup of its own. */
  | 'replace'

export function compareItem(own: Checksum, base: Base, home: Checksum): Step {
  if (own === home) return 'same'
  const changedHere = own !== base.own
  const changedAtHome = home !== base.home
  if (changedHere && changedAtHome) return 'replace'
  if (changedHere) return 'send'
  return changedAtHome ? 'take' : 'same'
}
