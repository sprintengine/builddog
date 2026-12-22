import { expect, test } from 'vitest'

import { placeLine, type DockerStatus } from '../../../../shared/containers'
import { DOCKER_INSTALL_URL, DOCKER_LINUX_INSTALL, placeOffer, placeState } from './containerPlaces'

const status = (patch: Partial<DockerStatus>): DockerStatus => ({
  state: 'ready',
  words: '',
  imageReady: true,
  canStart: null,
  ...patch,
})

test("a place's state: Docker answers, installed but not running, nothing installed, or not asked", () => {
  expect(placeState(status({ state: 'ready' }))).toBe('ready')
  expect(placeState(status({ state: 'stopped', canStart: 'colima' }))).toBe('not-running')
  expect(placeState(status({ state: 'not-running' }))).toBe('not-running')
  expect(placeState(status({ state: 'missing' }))).toBe('missing')
  expect(placeState(status({ state: 'unreachable' }))).toBe('unreachable')
})

test('what each state is offered', () => {
  // Docker answers: nothing to set up.
  expect(placeOffer(status({ state: 'ready', os: 'Darwin', homebrew: true }), true)).toBeNull()
  // Colima installed and stopped: start it, here or on an SSH machine.
  expect(placeOffer(status({ state: 'stopped', canStart: 'colima', os: 'Darwin' }), true)).toEqual({ kind: 'start' })
  expect(placeOffer(status({ state: 'stopped', canStart: 'colima', os: 'Darwin' }), false)).toEqual({ kind: 'start' })
  // Docker Desktop installed on Windows, with nothing that answers: start it.
  // Nothing at all on this PC on Windows: Docker's installers are linked, as on a Mac without Homebrew.
  expect(placeOffer(status({ state: 'missing', os: 'Windows_NT' }), true)).toEqual({
    kind: 'link',
    url: DOCKER_INSTALL_URL,
  })
  expect(placeOffer(status({ state: 'stopped', canStart: 'docker-desktop' }), true)).toEqual({ kind: 'start' })
  // Docker installed and not running: BuildDog does not know how to start it, so nothing is offered.
  expect(placeOffer(status({ state: 'not-running', os: 'Linux' }), false)).toBeNull()
  // Nothing installed on this Mac: Homebrew installs Colima when it is there, else the installer's page.
  expect(placeOffer(status({ state: 'missing', os: 'Darwin', homebrew: true }), true)).toEqual({ kind: 'install' })
  expect(placeOffer(status({ state: 'missing', os: 'Darwin' }), true)).toEqual({
    kind: 'link',
    url: DOCKER_INSTALL_URL,
  })
  // On Linux, here or there, the command is shown and never run.
  expect(placeOffer(status({ state: 'missing', os: 'Linux' }), false)).toEqual({
    kind: 'command',
    command: DOCKER_LINUX_INSTALL,
  })
  expect(placeOffer(status({ state: 'missing', os: 'Linux', homebrew: true }), true)).toEqual({
    kind: 'command',
    command: DOCKER_LINUX_INSTALL,
  })
  // A Mac reached over SSH is never installed on from here.
  expect(placeOffer(status({ state: 'missing', os: 'Darwin', homebrew: true }), false)).toBeNull()
  expect(placeOffer(status({ state: 'unreachable' }), true)).toBeNull()
})

test("a place's line says whether it can make containers", () => {
  expect(placeLine(status({ state: 'ready', version: '29.2.1', context: 'colima' }))).toBe(
    'Docker 29.2.1 is running (Colima), so it can make containers.',
  )
  expect(placeLine(status({ state: 'ready', version: '28.0.0', context: 'default' }))).toBe(
    'Docker 28.0.0 is running, so it can make containers.',
  )
  expect(placeLine(status({ state: 'stopped', canStart: 'colima' }))).toMatch(
    /Colima is installed but not running\. Start it to make containers\./u,
  )
  expect(placeLine(status({ state: 'not-running' }))).toMatch(/^Docker is installed but not running/u)
  expect(placeLine(status({ state: 'missing' }))).toBe('You need Docker to make containers, and it isn’t installed.')
  expect(placeLine(status({ state: 'unreachable' }))).toBe('BuildDog couldn’t check for Docker there.')
})
