import { defineConfig } from 'vitest/config'

import base from './vitest.config'

// The wire measurement (`npm run measure:wire`, scripts/measure-wire.mjs): the
// suite's own setup and resolution, over the measurement files alone. They
// run nightly and never in `npm test`, whose projects include only `*.test.*`
// files, so none of them is picked up there.
const { projects: _projects, coverage: _coverage, ...test } = base.test!

export default defineConfig({
  ...base,
  test: {
    ...test,
    include: ['tests/measure/**/*.measure.ts'],
    // The figures are printed by the script, and a failing run shows its own output.
    silent: false,
  },
})
