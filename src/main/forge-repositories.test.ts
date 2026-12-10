import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { GhResult, GhRunner, GhRunOptions } from './github/gh'
import { FORGE_PAGE_SIZE, forgeListArgs, listForgeRepositories, parseForgeRepositories } from './forge-repositories'

function runner(result: Partial<GhResult>, seen: Array<{ args: string[]; options?: GhRunOptions }> = []): GhRunner {
  return {
    async run(args, options) {
      seen.push({ args, ...(options ? { options } : {}) })
      return { found: true, code: 0, stdout: '', stderr: '', ...result }
    },
    available: async () => true,
  }
}

test("each forge is asked through its own tool for one page, GitHub's organisations included", () => {
  const gh = forgeListArgs('gh', 2)
  assert.deepEqual(gh.slice(0, 4), ['api', '--method', 'GET', 'user/repos'])
  assert.ok(gh.includes('page=2'))
  assert.ok(gh.includes('sort=updated'))
  assert.ok(gh.includes('affiliation=owner,collaborator,organization_member'))
  assert.match(forgeListArgs('glab', 3)[1], /membership=true.*order_by=last_activity_at.*page=3$/u)
  assert.deepEqual(forgeListArgs('tea', 1).slice(-4), ['--limit', String(FORGE_PAGE_SIZE), '--page', '1'])
})

test('a page is read into repositories, and a record that cannot be cloned is left out', () => {
  const github = parseForgeRepositories(
    'gh',
    JSON.stringify([
      {
        full_name: 'acme/app',
        name: 'app',
        description: 'The app',
        pushed_at: '2026-12-01T10:00:00Z',
        clone_url: 'https://github.com/acme/app.git',
      },
      { full_name: 'acme/broken', name: 'broken' },
    ]),
  )
  assert.deepEqual(github, {
    listed: 2,
    repositories: [
      {
        fullName: 'acme/app',
        name: 'app',
        description: 'The app',
        updatedAt: '2026-12-01T10:00:00Z',
        cloneUrl: 'https://github.com/acme/app.git',
      },
    ],
  })
  const gitlab = parseForgeRepositories(
    'glab',
    JSON.stringify([
      {
        path_with_namespace: 'acme/api',
        path: 'api',
        last_activity_at: '2026-11-02T00:00:00Z',
        http_url_to_repo: 'https://gitlab.com/acme/api.git',
      },
    ]),
  )
  assert.equal(gitlab?.repositories[0]?.cloneUrl, 'https://gitlab.com/acme/api.git')
  // tea's keys follow its field names, and its link gains the suffix that git expects.
  const tea = parseForgeRepositories(
    'tea',
    JSON.stringify([
      { Owner: 'acme', Name: 'old', Updated: '2025-01-01T00:00:00Z', URL: 'https://codeberg.org/acme/old' },
      { owner: 'acme', name: 'new', updated: '2026-01-01T00:00:00Z', url: 'https://codeberg.org/acme/new' },
      { owner: 'acme', name: 'ssh', url: 'git@codeberg.org:acme/ssh.git' },
    ]),
  )
  assert.deepEqual(
    tea?.repositories.map((each) => [each.fullName, each.cloneUrl]),
    [
      ['acme/new', 'https://codeberg.org/acme/new.git'],
      ['acme/old', 'https://codeberg.org/acme/old.git'],
    ],
  )
  assert.equal(parseForgeRepositories('gh', 'not json'), null)
  assert.equal(parseForgeRepositories('gh', '{"message":"x"}'), null)
})

test('a full page says there may be more, and a failure is said in words with no prompt asked', async () => {
  const full = Array.from({ length: FORGE_PAGE_SIZE }, (_, index) => ({
    full_name: `acme/r${index}`,
    name: `r${index}`,
    clone_url: `https://github.com/acme/r${index}.git`,
  }))
  const seen: Array<{ args: string[]; options?: GhRunOptions }> = []
  const page = await listForgeRepositories('gh', 1, {
    runner: runner({ stdout: JSON.stringify(full) }, seen),
    cloneFolder: '/Users/dev/code',
  })
  assert.equal(page.ok && page.more, true)
  assert.equal(page.ok && page.cloneFolder, '/Users/dev/code')
  assert.equal(seen[0]?.options?.setEnv?.GH_PROMPT_DISABLED, '1')

  const refused = await listForgeRepositories('glab', 1, {
    runner: runner({ code: 1, stderr: 'ERROR: 401 Unauthorized' }),
    cloneFolder: '/Users/dev/code',
  })
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.message, /GitLab did not list your repositories\. ERROR: 401 Unauthorized/u)

  const missing = await listForgeRepositories('tea', 1, { runner: runner({ found: false }), cloneFolder: '/x' })
  assert.match(missing.ok ? '' : missing.message, /tea is not installed/u)
})
