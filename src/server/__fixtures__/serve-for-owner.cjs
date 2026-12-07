// Run by studio-server.extensions.test.ts under plain Node: requires the built
// server bundle as a library and starts a server on a fresh data directory.
// Beside the server it stands in for the one thing a desktop's shell does for
// its window: it mints the window ticket that an owner's connection presents
// (`rpc.windowTicket`), as the cross-client gate's host does.
//
// It talks on stdin and stdout, one JSON object per line. It says
// `{"ready": …}` once the server is up; `{"op":"ticket"}` is answered with
// `{"ticket": …}`, `{"op":"scheduler"}` with `{"scheduler": <whether the
// scheduled agents' scheduler runs>}`, `{"op":"webCode","route":…}` with
// `{"code": …}`, a browser's pairing code for the web listener (`loopback` or
// `tailnet`), and `{"op":"stop"}` stops the server and exits.
//
// Usage: node serve-for-owner.cjs <bundle> <dataDir> <appRoot> [<options>]
// where <options> is JSON merged into the server's options
// (`{"shareDesktopDataDir":true}`).

'use strict'

const { join } = require('node:path')
const { createInterface } = require('node:readline')

const [bundle, dataDir, appRoot, extra] = process.argv.slice(2)
const { startStudioServer } = require(bundle)

function say(line) {
  process.stdout.write(`${JSON.stringify(line)}\n`)
}

async function main() {
  const server = await startStudioServer({
    dataDir,
    logsDir: join(dataDir, 'logs'),
    version: 'extensions-smoke',
    packaged: false,
    appRoot,
    log: (message) => process.stderr.write(`[server] ${message}\n`),
    ...(extra ? JSON.parse(extra) : {}),
  })
  say({ ready: server.ready })
  createInterface({ input: process.stdin }).on('line', (line) => {
    const request = JSON.parse(line)
    if (request.op === 'ticket') {
      server.rpc.windowTicket({ windowKey: 'owner', origin: 'file://' }).then(
        (ticket) => say({ ticket }),
        (error) => say({ error: String(error) }),
      )
    } else if (request.op === 'webCode') {
      say({ code: server.web.sessions.mintPairingCode({ route: request.route }).code })
    } else if (request.op === 'scheduler') {
      say({ scheduler: server.core.scheduledAgents.running() })
    } else if (request.op === 'stop') {
      void server.stop().then(() => process.exit(0))
    }
  })
}

main().catch((error) => {
  say({ fatal: String((error && error.stack) || error) })
  process.exit(1)
})
