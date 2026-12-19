import { describe, expect, it } from 'vitest'
import { desktopWindowCsp } from './app-window-csp'

function directives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name) out.set(name, sources)
  }
  return out
}

describe('desktopWindowCsp', () => {
  it('lets no inline or evaluated script run in a built window', () => {
    const script = directives(desktopWindowCsp()).get('script-src') ?? []
    expect(script).toContain("'self'")
    expect(script).toContain("'wasm-unsafe-eval'")
    expect(script).not.toContain("'unsafe-inline'")
    expect(script).not.toContain("'unsafe-eval'")
  })

  it('names no web host, so the window cannot reach one by itself', () => {
    const policy = directives(desktopWindowCsp())
    for (const [name, sources] of policy) {
      for (const source of sources) {
        expect(source, `${name} ${source}`).not.toMatch(/^https?:/)
      }
    }
    expect(policy.get('default-src')).toEqual(["'self'"])
    expect(policy.get('object-src')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'none'"])
    expect(policy.get('form-action')).toEqual(["'none'"])
  })

  it('lets extension frames through, and the sockets to this BuildDog and to a paired machine', () => {
    const policy = directives(desktopWindowCsp())
    expect(policy.get('frame-src')).toContain('studio-ext:')
    // A paired machine's ticket is a socket to its tailnet address
    // (tailnet-peer-studio.ts), which the page cannot name when it is built.
    expect(policy.get('connect-src')).toEqual(expect.arrayContaining(['ws:', 'wss:']))
  })

  it('loosens only for the dev server', () => {
    const policy = directives(desktopWindowCsp({ dev: true }))
    expect(policy.get('script-src')).toContain("'unsafe-inline'")
    expect(policy.get('connect-src')).toContain('http://localhost:*')
  })
})
