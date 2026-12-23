import { AGENTS_VOLUME } from './container-agents'
import { LOGINS_LABEL, LOGINS_VOLUME } from './container-logins'
import { dockerCommand, type RunContainerInput } from './container-scripts'
import { RESIDENTS_CHROME } from './residents-image'

// How the container that the long-lived agents share is started
// (docs/design/long-lived-agents.md, "The container"), and the one thing that
// deleting it removes beside what deleting any container does: its logins.

/** Its logins volume, apart from the one that the chat containers share. */
export const RESIDENTS_LOGINS_VOLUME = `${LOGINS_VOLUME}-residents`

/** The volumes that it mounts, with a suite's or a development build's own suffix when there is one. */
export function residentsVolumes(suffix = ''): { loginsVolume: string; agentsVolume: string } {
  return { loginsVolume: `${RESIDENTS_LOGINS_VOLUME}${suffix}`, agentsVolume: `${AGENTS_VOLUME}${suffix}` }
}

/**
 * What `DockerDriver.run` is given for it: a chat container's settings, with
 * its own logins, no repository cache, and the variables that tell the server
 * inside that it is the agents' computer and whether it may have a browser.
 */
export function residentsRunInput(input: {
  name: string
  image: string
  machineId: string
  context: string | null
  volumes: { loginsVolume: string; agentsVolume: string }
  browser: boolean
}): RunContainerInput & { context: string | null } {
  return {
    name: input.name,
    image: input.image,
    machineId: input.machineId,
    context: input.context,
    ...input.volumes,
    repos: false,
    env: {
      BUILDDOG_RESIDENTS: '1',
      BUILDDOG_RESIDENTS_BROWSER: input.browser ? '1' : '0',
      BUILDDOG_RESIDENTS_CHROME: RESIDENTS_CHROME,
    },
  }
}

/** The agents' own logins volume, and never the one that the chat containers share. */
export function checkResidentsLogins(volume: string): string {
  // not-copy: The volume is one that BuildDog named, so only a programming mistake reaches this.
  if (!/^builddog-logins-residents[a-z0-9-]{0,30}$/u.test(volume)) throw new Error("Not the agents' logins volume.")
  return volume
}

/** Docker's template for the label that every logins volume carries. */
// not-copy: a Go template that Docker reads.
export const LOGINS_LABEL_TEMPLATE = `{{index .Labels "${LOGINS_LABEL}"}}`

/**
 * Remove the agents' logins volume once their container is gone, only when it
 * carries BuildDog's label. One that is gone already is fine.
 */
export function removeResidentsLoginsScript(volume: string, context: string | null = null): string {
  const docker = dockerCommand(context)
  const logins = checkResidentsLogins(volume)
  return `if [ "$(${docker} volume inspect -f '${LOGINS_LABEL_TEMPLATE}' ${logins} 2>/dev/null)" = "1" ]; then ${docker} volume rm ${logins} >/dev/null; fi`
}
