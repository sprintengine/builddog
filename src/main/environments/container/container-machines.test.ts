// A build without the server that a container runs (a checkout that skipped
// the server build): New container says so in one line, and how to fix it goes
// to the log, never into a window.

import { spawn } from 'node:child_process'
import { expect, test } from 'vitest'

import { copy } from '../../../shared/copy'
import { ContainerMachines, type ContainerMachinesStore } from './container-machines'

// Docker on the host answers as Colima's does; the script asked for is not run.
const colimaAnswers = () => spawn('/bin/sh', ['-c', 'printf "@@docker ready 29.2.1\\n@@context colima\\n"'])

function machines(hasServer: boolean) {
  const added: string[] = []
  const logged: string[] = []
  const store = {
    get: () => null,
    list: () => [],
    hostRunner: () => colimaAnswers,
    readyToAsk: () => Promise.resolve(),
    addContainer: (entry: { id: string }) => added.push(entry.id),
    updateContainer: () => undefined,
    setPreparing: () => undefined,
    connect: () => Promise.resolve({ ok: true as const }),
    connection: () => null,
    disconnect: () => undefined,
    forget: () => Promise.resolve({ ok: true as const }),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'sprintengine-studio-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this Mac',
    hasServer: () => hasServer,
    log: (message) => logged.push(message),
  })
  return { containers, added, logged }
}

test('a build without the server makes no container, and says so in one line', async () => {
  const { containers, added, logged } = machines(false)
  const status = await containers.status({ kind: 'local' })
  expect(status.state).toBe('ready')
  expect(status.noServer).toBe(true)
  const made = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  expect(made).toEqual({ ok: false, message: copy.server.noServerInBuild.container })
  expect(added).toEqual([])
  // The developer's fix is in the log, once however often Docker is asked.
  expect(logged.filter((line) => line.includes('build:server:wsl'))).toHaveLength(1)
})

test('a build with the server asks nothing more of Docker', async () => {
  const { containers, logged } = machines(true)
  const status = await containers.status({ kind: 'local' })
  expect(status.noServer).toBeUndefined()
  expect(status.words).toBe('Docker 29.2.1 is running on this Mac (Colima).')
  expect(logged).toEqual([])
})
