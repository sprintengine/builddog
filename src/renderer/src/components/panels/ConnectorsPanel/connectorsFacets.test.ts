import assert from 'node:assert/strict'

import type { MarketplacePluginEntry } from '../../../../../shared/marketplace/manifest'
import { buildConnectorEntries, connectorFacet, searchConnectors, sectionConnectors } from './connectorsFacets'
import { test } from 'vitest'

test('connectorsFacets', async () => {
  // The Connectors surface turns the registry's skills plugins into one grid,
  // grouped by category and searchable.

  function plugin(overrides: Partial<MarketplacePluginEntry> = {}): MarketplacePluginEntry {
    return {
      id: 'stripe-mcp',
      name: 'Stripe',
      publisher: { name: 'Stripe', verified: true },
      summary: 'Payments, billing, customers',
      category: 'Payments',
      icon: 'stripe.svg',
      latest: 1,
      provides: ['skills'],
      tags: ['claude-plugin'],
      source: 'https://github.com/acme/stripe',
      ...overrides,
    }
  }

  // --- category → facet bucketing -------------------------------------------

  // Every category word the surface meets buckets into one of the four named
  // facets rather than falling through to Other.
  assert.equal(connectorFacet('Deployments'), 'Infrastructure')
  assert.equal(connectorFacet('Code Hosting'), 'Infrastructure')
  assert.equal(connectorFacet('Testing'), 'Infrastructure')
  assert.equal(connectorFacet('Observability'), 'Infrastructure')
  assert.equal(connectorFacet('Payments'), 'Payments')
  assert.equal(connectorFacet('Database'), 'Data')
  assert.equal(connectorFacet('Search'), 'Data')
  assert.equal(connectorFacet('Documentation'), 'Productivity')
  assert.equal(connectorFacet('Knowledge'), 'Productivity')
  assert.equal(connectorFacet('Planning'), 'Productivity')
  assert.equal(connectorFacet('Design'), 'Productivity')
  // An unknown category is preserved as Other, never guessed into a named facet.
  assert.equal(connectorFacet('Weather'), 'Other')
  assert.equal(connectorFacet(''), 'Other')

  // --- the grid's population ------------------------------------------------

  {
    const entries = buildConnectorEntries([plugin()])
    assert.equal(entries.length, 1)
    const stripe = entries[0]
    assert.equal(stripe.key, 'registry:stripe-mcp')
    assert.deepEqual(stripe.componentLabels, ['Skill pack'])
    assert.equal(stripe.facet, 'Payments')
  }

  // A skills entry is listed in the Plugins catalogue; a cli-only entry has its
  // own canvas and is dropped from this one.
  {
    const entries = buildConnectorEntries([
      plugin({ id: 'review-skills', provides: ['skills'] }),
      plugin({ id: 'cli-only', provides: ['cli'] }),
      plugin({ id: 'full-stack', provides: ['skills', 'cli'] }),
    ])
    assert.deepEqual(
      entries.map((entry) => entry.id),
      ['review-skills', 'full-stack'],
    )
    assert.equal(entries[0].plugin.id, 'review-skills', 'the detail panel gets the plugin itself')
  }

  // --- search ----------------------------------------------------------------

  {
    const entries = buildConnectorEntries([
      plugin(),
      plugin({ id: 'railway-mcp', name: 'Railway', category: 'Deployments', summary: 'Deploys, services, logs' }),
    ])
    // Name match.
    assert.deepEqual(
      searchConnectors(entries, 'railway').map((e) => e.id),
      ['railway-mcp'],
    )
    // Summary match.
    assert.deepEqual(
      searchConnectors(entries, 'billing').map((e) => e.id),
      ['stripe-mcp'],
    )
    // Category match.
    assert.deepEqual(
      searchConnectors(entries, 'payments').map((e) => e.id),
      ['stripe-mcp'],
    )
    // Empty query returns everything.
    assert.equal(searchConnectors(entries, '   ').length, 2)
    // No match.
    assert.equal(searchConnectors(entries, 'zzz').length, 0)
  }

  // Registry tag/categories facets are searchable too.
  {
    const entries = buildConnectorEntries([plugin({ tags: ['webhooks'], categories: ['Finance'] })])
    assert.equal(searchConnectors(entries, 'webhooks').length, 1)
    assert.equal(searchConnectors(entries, 'finance').length, 1)
  }

  // --- the category bucket a row renders under -------------------------------
  // The facet TABS that filtered across every source went with the browse grid
  // (source-tabs ruling, 2026-09-05): a category is a group inside a source's own
  // tab now, so what an entry carries is the bucket, not a filter.
  {
    const entries = buildConnectorEntries([
      plugin({ id: 'railway-mcp', name: 'Railway', category: 'Deployments' }),
      plugin({ id: 'supabase-mcp', name: 'Supabase', category: 'Database' }),
      plugin(),
    ])
    assert.deepEqual(
      entries.map((entry) => [entry.id, entry.facet]),
      [
        ['railway-mcp', 'Infrastructure'],
        ['supabase-mcp', 'Data'],
        ['stripe-mcp', 'Payments'],
      ],
    )
  }

  // --- category sections ------------------------------------------------------

  // One section per non-empty bucket, in the declared order, with the unmapped
  // bucket last under a plain "More" heading. Empty buckets are dropped, and no
  // section hides half of itself: the pager walks the whole tab (source-tabs
  // ruling, 2026-09-05), which a section with its own cutoff could not be part of.
  {
    const entries = buildConnectorEntries([
      plugin({ id: 'railway-mcp', name: 'Railway', category: 'Deployments' }),
      plugin({ id: 'weather-mcp', name: 'Weather', category: 'Weather' }),
      plugin(),
    ])
    const sections = sectionConnectors(entries)
    assert.deepEqual(
      sections.map((section) => section.title),
      ['Infrastructure', 'Payments', 'More'],
    )
    assert.deepEqual(
      sections[0].entries.map((entry) => entry.id),
      ['railway-mcp'],
    )
    assert.deepEqual(
      sections[2].entries.map((entry) => entry.id),
      ['weather-mcp'],
    )
  }

  // No entries → no sections (the tab's empty/no-match sentence owns that copy).
  assert.deepEqual(sectionConnectors([]), [])

  console.log('connectors-facets guard passed')
})
