import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'

import { GlobalSurfaceShell } from './GlobalSurfaceShell'
import { test } from 'vitest'

test('GlobalSurfaceShell', async () => {
  function run(name: string, body: () => void): void {
    try {
      body()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`not ok - ${name}`)
      throw error
    }
  }

  // The mockup §1/§2 anatomy: a labelled surface region → surface bar (the door's
  // NAME, nothing else) → body of an optional internal rail beside the canvas. Each slot is proven present when
  // supplied and absent when omitted. The bar carries no status chip and no counts
  // line: state belongs to the thing that has it, not to the title of the room.
  run('renders the full anatomy when every slot is supplied', () => {
    const html = renderToStaticMarkup(
      <GlobalSurfaceShell
        ariaLabel="Roadmap"
        bar={{
          title: 'summer26',
        }}
        rail={
          <button type="button" data-testid="rail-row">
            summer26
          </button>
        }
      >
        <div data-testid="canvas">board</div>
      </GlobalSurfaceShell>,
    )
    // The surface is a labelled region landmark, not a dialog (no role="dialog",
    // no aria-modal) — it is a page, so nothing here traps focus or scrims. It is
    // programmatically focusable (`tabindex="-1"`, never in the tab order) so a
    // surface that mounts from a control that unmounted with it — an Extensions
    // home tile — can take the focus that click dropped on the floor.
    assert.match(html, /<section tabindex="-1" aria-label="Roadmap"/, 'the surface is a labelled region landmark')
    assert.doesNotMatch(html, /role="dialog"|aria-modal/, 'the surface is a page, never a dialog')
    // Surface bar: the name as the heading.
    assert.match(html, /<h2[^>]*>summer26<\/h2>/, 'the bar renders the title as the region heading')
    assert.doesNotMatch(html, /Active|2 tracks/, 'the bar carries no status chip and no counts line')
    // Rail (a labelled list aside), and canvas.
    assert.match(html, /<aside aria-label="Roadmap list"/, 'the rail is a labelled list aside owned by the surface')
    assert.match(html, /data-testid="rail-row"/, 'the rail content renders')
    assert.match(html, /data-testid="canvas"/, 'the canvas renders the children')
  })

  run('renders canvas-only when the bar and rail are omitted (the Roadmap T1 tenant)', () => {
    const html = renderToStaticMarkup(
      <GlobalSurfaceShell ariaLabel="Roadmap">
        <div data-testid="board">self-chromed board</div>
      </GlobalSurfaceShell>,
    )
    assert.match(html, /<section tabindex="-1" aria-label="Roadmap"/, 'the region landmark is always present')
    assert.doesNotMatch(html, /<h2/, 'no surface bar is rendered without bar content — the canvas self-chromes')
    assert.doesNotMatch(html, /<aside/, 'no rail is rendered when omitted')
    assert.match(html, /data-testid="board"/, 'the canvas hosts the surface content full-width')
  })

  run('the bar keeps its back chevron and the title of the surface', () => {
    const html = renderToStaticMarkup(
      <GlobalSurfaceShell ariaLabel="Automations" bar={{ title: 'nightly-review' }} onBack={() => {}} canGoBack>
        <div>canvas</div>
      </GlobalSurfaceShell>,
    )
    assert.match(html, /aria-label="Back"/, 'the chevron is the one way out')
    assert.match(html, /<h2[^>]*>nightly-review<\/h2>/, 'and the bar shows the title that the surface gave')
  })

  console.log('GlobalSurfaceShell anatomy tests passed')
})
