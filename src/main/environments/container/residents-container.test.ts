import { afterAll, expect, test } from 'vitest'

import { removeStandIns, standInDocker } from './__fixtures__/docker-exe-stand-in'
import { removeContainerScript, runContainerArgs, runContainerScript } from './container-scripts'
import {
  LOGINS_LABEL_TEMPLATE,
  removeResidentsLoginsScript,
  residentsRunInput,
  residentsVolumes,
} from './residents-container'

// How the long-lived agents' container is started and deleted, with both of
// the ways that BuildDog drives Docker (docs/design/long-lived-agents.md).

const NAME = 'builddog-0123456789abcdef'
const T = { timeoutMs: 20_000 }
const input = (browser = true) =>
  residentsRunInput({
    name: NAME,
    image: 'builddog-agent:0123456789ab',
    machineId: '0123456789abcdef',
    context: null,
    volumes: residentsVolumes('-suite'),
    browser,
  })

afterAll(removeStandIns)

test('it has its own home and logins, the agent cache read-only, and neither the repository cache nor a folder of the host', () => {
  const script = runContainerScript(input())
  expect(script.match(/-v \S+/gu)).toEqual([
    `-v ${NAME}-home:/home/node`,
    '-v builddog-logins-residents-suite:/studio-logins',
    '-v builddog-agents-suite:/studio-agents:ro',
  ])
  expect(script).not.toContain('builddog-repos')
  expect(script).toContain(' --cap-drop ALL --security-opt no-new-privileges ')
})

test('the server in it is told that it is the agents’ computer, and whether it may have a browser', () => {
  expect(runContainerScript(input())).toContain(
    ' -e BUILDDOG_RESIDENTS=1 -e BUILDDOG_RESIDENTS_BROWSER=1 -e BUILDDOG_RESIDENTS_CHROME=/opt/chrome/chrome ',
  )
  expect(runContainerScript(input(false))).toContain(' -e BUILDDOG_RESIDENTS_BROWSER=0 ')
  expect(() => runContainerScript({ ...input(), env: { BUILDDOG_X: '1; id' } })).toThrow()
})

test('Docker on Windows is given the same words', async () => {
  const { driver, args } = standInDocker([{ when: 'volume create' }, { when: 'run -d' }])
  expect(await driver.run(input(), T)).toEqual({ ok: true })
  const expected = runContainerArgs(input())
  expect(args()).toEqual([...expected.volumes, expected.run])
})

test('a container that is made again keeps its home, and one that is deleted does not', async () => {
  expect(removeContainerScript(NAME)).toContain(`volume rm ${NAME}-home`)
  expect(removeContainerScript(NAME, null, { keepHome: true })).not.toContain('volume')
  for (const keepHome of [true, false]) {
    const { driver, args } = standInDocker([
      { when: 'version', stdout: '29.2.1\n' },
      { when: 'volume inspect', stdout: '1\n' },
      { when: 'volume rm' },
      { when: 'inspect', stdout: '1\n' },
      { when: 'rm -f' },
    ])
    expect((await driver.remove(NAME, null, { ...T, keepHome })).removed).toBe('yes')
    expect(args().some((each) => each[0] === 'volume')).toBe(!keepHome)
  }
})

test('deleting it removes its own logins volume only, and never the one that chat containers share', async () => {
  const volume = residentsVolumes().loginsVolume
  expect(removeResidentsLoginsScript(volume)).toContain('docker volume rm builddog-logins-residents ')
  expect(() => removeResidentsLoginsScript('builddog-logins')).toThrow()
  const ours = standInDocker([{ when: 'volume inspect', stdout: '1\n' }, { when: 'volume rm' }])
  expect(await ours.driver.removeResidentsLogins(volume, null, T)).toEqual({ ok: true })
  expect(ours.args()).toEqual([
    ['volume', 'inspect', '-f', LOGINS_LABEL_TEMPLATE, volume],
    ['volume', 'rm', volume],
  ])
  const gone = standInDocker([{ when: 'volume inspect', code: 1 }])
  expect(await gone.driver.removeResidentsLogins(volume, null, T)).toEqual({ ok: true })
  await expect(gone.driver.removeResidentsLogins('builddog-logins', null, T)).rejects.toThrow()
})
