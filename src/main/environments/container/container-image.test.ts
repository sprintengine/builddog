import assert from 'node:assert/strict'
import { test } from 'vitest'

import { AGENTS, agentKey } from './container-agents'
import { containerImage, imageContextFiles, publishedImageName, recipeDigest, withServerLayer } from './container-image'

// The image a container gets (docs/design/container-chats.md): a pinned base
// and BuildDog's server, with no agent CLI in it, so it changes only with the
// base or the app's version.

test('the image holds no agent CLI, and the same build always names the same image', () => {
  const image = containerImage()
  assert.equal(image.tag, containerImage().tag)
  assert.match(image.tag, /^builddog-agent:[a-f0-9]{12}$/u)
  assert.match(image.dockerfile, /^FROM node:22-bookworm-slim@sha256:[a-f0-9]{64}$/mu)
  assert.doesNotMatch(image.dockerfile, /npm install|curl -fsSL? https:\/\/(?!github\.com)/u)
  assert.deepEqual(image.refused, [])
})

test("each agent's command is a link into the agent cache, at this build's version for the image's own architecture", () => {
  const { dockerfile, agents } = containerImage()
  const links = dockerfile.split('\n').filter((line) => line.includes('ln -s /studio-agents/'))
  assert.equal(links.length, AGENTS.length)
  assert.match(dockerfile, /^RUN arch="\$\(dpkg --print-architecture\)" \\$/mu)
  const codex = AGENTS.find((agent) => agent.cli === 'codex')!
  assert.ok(dockerfile.includes(` && ln -s /studio-agents/codex-0.169.0-$arch/bin/codex /usr/local/bin/codex \\`))
  assert.equal(agentKey(codex, '$arch'), 'codex-0.169.0-$arch')
  assert.ok(
    dockerfile.includes(
      ` && ln -s /studio-agents/cursor-2026.12.15-99da7c2-$arch/dist/cursor-agent /usr/local/bin/cursor-agent \\`,
    ),
  )
  assert.match(
    dockerfile,
    /ln -s \/studio-agents\/muse-script-[a-f0-9]{12}-\$arch\/\.local\/bin\/muse \/usr\/local\/bin\/muse/u,
  )
  // A container made from it can be given every agent, by name.
  assert.deepEqual(
    agents.map((agent) => agent.name),
    AGENTS.map((agent) => agent.name),
  )
})

test('the GitHub CLI is checked against its published digest, and nothing secret is built in', () => {
  const { dockerfile } = containerImage()
  assert.match(dockerfile, /sha256sum -c -/u)
  assert.match(dockerfile, /gh_2\.83\.1_linux_\$arch\.tar\.gz/u)
  assert.doesNotMatch(dockerfile, /TOKEN|API_KEY|\.credentials/u)
  // Where the logins volume mounts belongs to the agent's user; Studio fills it after each start.
  // So do the repository cache's mount point and the server's folder.
  assert.match(
    dockerfile,
    /^RUN mkdir -p \/studio-logins \/studio-repos \/studio-agents \/opt\/builddog && chown node:node \/studio-logins \/studio-repos \/studio-agents \/opt\/builddog$/mu,
  )
})

const SERVER = { version: '0.4.0', digest: 'ab'.repeat(32) }

test("BuildDog's server is the image's last layers, Node before the server, and its version and payload name the tag", () => {
  const image = containerImage(SERVER)
  assert.deepEqual(image.server, SERVER)
  const steps = image.dockerfile.split('\n').filter((line) => /^(FROM|RUN|COPY|USER|CMD) /u.test(line))
  // The base first, then Node, then the server, then the server's check: an app update
  // changes only the server's tree, so it rebuilds only what follows the base.
  const at = (pattern: RegExp) => steps.findIndex((line) => pattern.test(line))
  assert.ok(at(/^COPY .*runtime\/node-/u) < at(/^COPY .*server-0\.4\.0\//u))
  assert.deepEqual(steps.slice(-3), [
    'COPY --chown=node:node runtime/node-v24.21.0/ /opt/builddog/runtime/node-v24.21.0/',
    'COPY --chown=node:node server-0.4.0/ /opt/builddog/server-0.4.0/',
    `RUN out="$(/opt/builddog/runtime/node-v24.21.0/bin/node /opt/builddog/server-0.4.0/server.cjs --version)" && [ "$out" = '0.4.0' ]`,
  ])
  // Everything before the server's layers is the image without it.
  const without = containerImage()
  assert.ok(image.dockerfile.startsWith(without.dockerfile))
  // The tag moves with the server's version and with its payload, and with nothing else of it.
  assert.notEqual(image.tag, without.tag)
  assert.notEqual(containerImage({ ...SERVER, version: '0.4.1' }).tag, image.tag)
  assert.notEqual(containerImage({ ...SERVER, digest: 'cd'.repeat(32) }).tag, image.tag)
  assert.equal(containerImage({ ...SERVER }).tag, image.tag)
  assert.equal(withServerLayer(without, SERVER).tag, image.tag)
  // Names spelled into the Dockerfile are BuildDog's and checked.
  assert.throws(() => containerImage({ version: '0.4.0; id', digest: SERVER.digest }))
  assert.throws(() => containerImage({ version: '0.4.0', digest: 'not hex' }))
})

test("the build's context adds the Dockerfile and the install's markers to the SSH install's archive", () => {
  const image = containerImage(SERVER)
  const files = imageContextFiles(image, 'ef'.repeat(32))
  assert.deepEqual(
    files.map((file) => [file.path, file.data.toString('utf8')]),
    [
      ['Dockerfile', image.dockerfile],
      ['runtime/node-v24.21.0/.ready', 'ef'.repeat(32)],
      ['server-0.4.0/.ready', SERVER.digest],
    ],
  )
  assert.throws(() => imageContextFiles(containerImage(), 'ef'.repeat(32)))
})

test('the published image has the tag that the app works out, and its recipe label is the digest that the tag shortens', () => {
  const image = containerImage(SERVER)
  const tag = image.tag.slice(image.tag.indexOf(':') + 1)
  assert.equal(publishedImageName(image), `ghcr.io/sprintengine/builddog-container:${tag}`)
  assert.equal(publishedImageName(image, '127.0.0.1:5000/suite'), `127.0.0.1:5000/suite:${tag}`)
  assert.match(recipeDigest(image), /^[a-f0-9]{64}$/u)
  assert.ok(recipeDigest(image).startsWith(tag))
  // Another version is another image, so a nightly and the stable promoted from it each have their own.
  assert.notEqual(
    publishedImageName(containerImage({ ...SERVER, version: '0.4.0-nightly.20261211.7' })),
    publishedImageName(image),
  )
})
