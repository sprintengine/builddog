import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  DoorModuleNotInstalledSurface,
  ModuleNotInstalledSurface,
  moduleLabelForMode,
  absentWorkspaceModule,
} from './ModuleAbsenceSurfaces'
import { test } from 'vitest'

test('ModuleAbsenceSurfaces', async () => {
  // Module absence surfaces: the workspace-level and per-tab "module not
  // installed" states. Rendered statically (the same way the settings-row tests
  // render) so copy, labeling, and the one action are pinned without a DOM.

  function testNotInstalledSurfaceNamesTheModuleAndOffersInstall(): void {
    const html = renderToStaticMarkup(<ModuleNotInstalledSurface label="Calendar" onOpenMarketplace={() => {}} />)
    assert.match(html, /Calendar isn’t installed/)
    assert.match(html, /This workspace needs the/, 'the surface says the data is untouched')
    assert.match(html, /Find it in Plugins/, 'the install affordance is present')
    assert.match(html, /aria-label="Extension not installed"/)
  }

  function testModeLabelFallsBackToCapitalizedId(): void {
    assert.equal(moduleLabelForMode('calendar'), 'Calendar')
  }

  // The door-level absence surface — door name, one sentence, one CTA
  // into Extensions — with copy that stays honest between "not installed" and
  // "installed but disabled".
  function testDoorNotInstalledSurfaceNamesTheDoorAndOffersExtensions(): void {
    const html = renderToStaticMarkup(<DoorModuleNotInstalledSurface label="Reviews" onOpenExtensions={() => {}} />)
    assert.match(html, /Reviews/)
    assert.match(html, /The Reviews extension isn’t installed\./)
    assert.match(html, /Find it in Plugins/, 'the single CTA is present')
    assert.match(html, /aria-label="Extension not installed"/)

    const disabled = renderToStaticMarkup(
      <DoorModuleNotInstalledSurface label="Reviews" installed onOpenExtensions={() => {}} />,
    )
    assert.match(disabled, /The Reviews extension is turned off\./)
    assert.doesNotMatch(disabled, /isn’t installed\./, 'a disabled module is never called uninstalled')
  }

  // The rule behind the surface above: a saved chat of a type that nothing
  // registers any more is named by its mode, and the shell's own is never absent.
  function testOnlyAnUnknownModeIsAbsent(): void {
    assert.equal(absentWorkspaceModule('standard'), null)
    assert.equal(absentWorkspaceModule('tide-tables'), 'Tide-tables')
  }

  testOnlyAnUnknownModeIsAbsent()
  testNotInstalledSurfaceNamesTheModuleAndOffersInstall()
  testModeLabelFallsBackToCapitalizedId()
  testDoorNotInstalledSurfaceNamesTheDoorAndOffersExtensions()
  console.log('ModuleAbsenceSurfaces tests passed')
})
