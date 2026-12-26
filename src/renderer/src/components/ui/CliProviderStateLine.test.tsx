import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { CliProviderStateLine } from './CliProviderStateLine'
import { resolveCliProviderState, type CliProbeStatus } from './cliProviderState'

const line = (installed: boolean | null, probe: CliProbeStatus) =>
  renderToStaticMarkup(
    <CliProviderStateLine
      state={resolveCliProviderState(
        installed === null ? undefined : ({ installed } as Parameters<typeof resolveCliProviderState>[0]),
        probe,
      )}
      binary="claude"
    />,
  )

test('a check that gave no answer stands out from one that did', () => {
  for (const unanswered of [line(null, 'error'), line(null, 'ready')]) expect(unanswered).toContain('--tone-warn')
  for (const answered of [line(true, 'ready'), line(false, 'ready'), line(null, 'loading')])
    expect(answered).not.toContain('--tone-warn')
})
