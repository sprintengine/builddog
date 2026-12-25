// The small harness of the gates' own probes: each says what the gate must
// find or let pass, and one that fails does not stop the rest.

let failures = 0

export function probe(name, fn) {
  try {
    fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    failures += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  }
}

/** Ends the run: exit 1 when a probe failed. */
export function finishProbes(gate) {
  if (failures > 0) {
    console.error(`\n${gate} probes: ${failures} failed`)
    process.exit(1)
  }
  console.log(`${gate} probes: all passed`)
}
