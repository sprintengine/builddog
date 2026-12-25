// A machine that ssh has not met: a server on this computer that takes the key
// exchange as far as showing its host key, which is where ssh asks a person
// whether to trust it. Nobody can sign in to it, and it has no private key: ssh
// asks before it checks the signature.

import { createHash } from 'node:crypto'
import { createServer } from 'node:net'

const KEXINIT = 20
const KEX_ECDH_INIT = 30
const KEX_ECDH_REPLY = 31

const text = (value) => {
  const bytes = Buffer.from(value)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([length, bytes])
}

// The same bytes in every run, so that the fingerprint in the picture is too.
const fixed = (name, size) => createHash('sha512').update(name).digest().subarray(0, size)

function packet(payload) {
  const padding = 8 - ((payload.length + 5) % 8) + 8
  const head = Buffer.alloc(5)
  head.writeUInt32BE(payload.length + padding + 1)
  head[4] = padding
  return Buffer.concat([head, payload, Buffer.alloc(padding)])
}

function kexInit() {
  const lists = [
    'curve25519-sha256',
    'ssh-ed25519',
    'aes128-ctr',
    'aes128-ctr',
    'hmac-sha2-256',
    'hmac-sha2-256',
    'none',
    'none',
    '',
    '',
  ]
  return Buffer.concat([Buffer.from([KEXINIT]), fixed('cookie', 16), ...lists.map(text), Buffer.alloc(5)])
}

function hostKeyReply() {
  const key = Buffer.concat([text('ssh-ed25519'), text(fixed('host key', 32))])
  const signature = Buffer.concat([text('ssh-ed25519'), text(fixed('signature', 64))])
  return Buffer.concat([Buffer.from([KEX_ECDH_REPLY]), text(key), text(fixed('exchange', 32)), text(signature)])
}

function meet(socket) {
  socket.on('error', () => {})
  socket.write('SSH-2.0-stranger\r\n')
  socket.write(packet(kexInit()))
  let received = Buffer.alloc(0)
  let greeted = false
  socket.on('data', (chunk) => {
    received = Buffer.concat([received, chunk])
    if (!greeted) {
      const end = received.indexOf('\n')
      if (end < 0) return
      received = received.subarray(end + 1)
      greeted = true
    }
    while (received.length > 5 && received.length >= received.readUInt32BE(0) + 4) {
      if (received[5] === KEX_ECDH_INIT) socket.write(packet(hostKeyReply()))
      received = received.subarray(received.readUInt32BE(0) + 4)
    }
  })
}

/** Starts the machine on a port of this computer, and answers with what stops it. */
export function startStranger(port) {
  const sockets = new Set()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    meet(socket)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () =>
      resolve(() => {
        for (const socket of sockets) socket.destroy()
        server.close()
      }),
    )
  })
}
