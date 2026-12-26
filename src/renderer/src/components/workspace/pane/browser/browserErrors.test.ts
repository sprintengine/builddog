import { describe, expect, it } from 'vitest'

import { describeBrowserError } from './browserErrors'

const refused = (url: string) => describeBrowserError({ code: -102, description: 'ERR_CONNECTION_REFUSED', url })

describe('describeBrowserError', () => {
  it.each([
    ['http://localhost:3000/', '3000'],
    ['http://127.0.0.1:42025/x', '42025'],
    ['http://[::1]:8080/', '8080'],
    ['http://app.localhost/', '80'],
  ])('says that no server is running at %s', (url, port) => {
    expect(refused(url)).toMatchObject({
      heading: `Nothing is running on port ${port}`,
      line: 'Start your server, then reload.',
    })
  })

  it('keeps the general words for another site that refuses', () => {
    expect(refused('https://example.com/').heading).not.toContain('port')
  })
})
