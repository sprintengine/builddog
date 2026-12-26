import { copy } from '../../../../shared/copy'
import type { TailnetDevice } from '../../../../shared/tailnet'
import type { TailnetMachine } from '../../../../shared/tailnet-machines'
import { tailnetApi } from '../../studio/tailnet'
import { reportDone } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { confirmRevoke } from '../actions/confirmRevoke'

// Taking away what a computer, a phone or an MCP client may do here, asked the
// same way wherever its Remove access is. The question names exactly what the
// server then removes (`createStudioTailnetDomain`): an MCP client goes alone,
// and a computer takes with it everything bound to the same Tailscale node.

const words = copy.settings.remoteTailnetSettingsTab

/** Remove one MCP client. */
function removeClient(device: TailnetDevice): Promise<boolean> {
  return confirmRevoke({
    name: device.name,
    body: words.revokeClientBody,
    act: () => tailnetApi.tailnetRevokeDevice(device.id),
  })
}

/**
 * Remove a computer or a phone: what it may do here, and what this one may do
 * there, in one call. A row that ended one half and left the other live is how
 * a "removed" machine kept answering. Its row goes with the status that the
 * server pushes. A computer that holds nothing here is only unpaired, and the question
 * says that.
 */
export function removeMachine(
  machine: Pick<TailnetMachine, 'name' | 'inbound' | 'outbound'>,
  devices: readonly TailnetDevice[],
): Promise<boolean> {
  const { name, inbound, outbound } = machine
  const nodes = inbound?.nodes ?? []
  const clients = devices.filter(
    (device) => device.origin.kind === 'oauth' && device.boundNode !== undefined && nodes.includes(device.boundNode),
  )
  // Only a device bound to a node can be told apart on another machine.
  const elsewhere = nodes.length > 0
  const body = words.revokeMachineBody(
    name,
    inbound ? { clients: clients.map((client) => client.name), elsewhere } : null,
    outbound !== null,
  )
  const act = () =>
    tailnetApi.tailnetForgetMachine({
      deviceIds: inbound?.devices.map((device) => device.id),
      connectionId: outbound?.connectionId,
    })
  if (inbound) return confirmRevoke({ name, body, act, ...(elsewhere ? { after: words.cutOffEverywhere(name) } : {}) })
  return confirmAction({
    title: words.unpairTitle(name),
    body,
    confirmLabel: copy.remote.machineRow.unpair,
    pendingLabel: words.unpairing,
    failed: words.couldNotUnpair(name),
    act,
  }).then((did) => {
    if (did) reportDone(words.unpaired(name))
    return did
  })
}

/** Remove one device by itself, as a row that shows no more than a connected device does. */
export function removeDevice(device: TailnetDevice, devices: readonly TailnetDevice[]): Promise<boolean> {
  if (device.origin.kind === 'oauth') return removeClient(device)
  const { id, name, scopes, boundNode } = device
  return removeMachine(
    { name, inbound: { devices: [{ id, scopes }], scopes, nodes: boundNode ? [boundNode] : [] }, outbound: null },
    devices,
  )
}
