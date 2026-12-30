import assert from 'node:assert/strict'
import { environmentsForTest } from '../../../hooks/environments.double'

import { EXTENSION_IDEAS } from './extensionIdeas'
import { JSDOM } from 'jsdom'
import { CHAT_COMPOSER_PLACEHOLDER } from './composerPlaceholder'
import { standInImageDecoding } from '../../../../../../tests/image-decoding'
import { bundledPermissionModes } from '../../../../../../tests/permission-modes'
import {
  composerDisabled,
  composerField,
  composerPlaceholder,
  composerText,
  typeIntoComposer,
} from '../../../../../../tests/composer-field'
import { test, vi } from 'vitest'

import { agentSetupDouble } from '../../../studio/agentSetup.double'
import { adoptExtensionsDouble } from '../../../studio/extensions.double'

// What the window's Studio is extended with: answered from this test's own stand-in for the window.
vi.mock('../../../studio/extensions', () => import('../../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)
vi.mock('../../../studio/agentSkills', () => import('../../../studio/agentSkills.double'))

vi.mock('../../../studio/agentSetup', () => import('../../../studio/agentSetup.double'))

// What each project's New chat remembers about its Worktree switch, as any
// machine's Studio would answer it (`newChatMemory.*`): kept here by folder,
// with every ask and write recorded. This window's own machine is read from
// the store's launch settings instead, which the checks set directly.
// The policy of the machine that is picked, where a check gives it one.
const machinePolicy = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../../studio/machineManagedPolicy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../studio/machineManagedPolicy')>()
  return {
    ...actual,
    useMachineManagedPolicy: (...of: Parameters<typeof actual.useMachineManagedPolicy>) => {
      const said = actual.useMachineManagedPolicy(...of)
      return (machinePolicy.managed as typeof said) ?? said
    },
  }
})

const newChatMemory = vi.hoisted(() => ({
  worktree: new Map<string, boolean>(),
  // While set, a machine is asked and never answers.
  silent: false,
  reads: [] as Array<{ route: string; folder: string }>,
  writes: [] as Array<{ route: string; folder: string; worktree: boolean }>,
}))
vi.mock('../../../studio/newChatMemory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../studio/newChatMemory')>()
  return {
    ...actual,
    readNewChatMemory: async (target: { route: string }, folder: string) => {
      newChatMemory.reads.push({ route: target.route, folder })
      if (newChatMemory.silent) return new Promise(() => {})
      return { ok: true, value: { projectRoot: folder, worktree: newChatMemory.worktree.get(folder) ?? true } }
    },
    rememberNewChatWorktree: async (target: { route: string }, folder: string, worktree: boolean) => {
      newChatMemory.writes.push({ route: target.route, folder, worktree })
      newChatMemory.worktree.set(folder, worktree)
      return { ok: true, value: { projectRoot: folder, worktree } }
    },
  }
})

test('NewAgentPanel', async () => {
  // The launch surface behind the tab strip's "+". Rendered for real,
  // because the acceptance is about what a person sees and presses:
  //
  //   1. the row shows what a launch usually changes — the engine and its
  //      access — while how it starts and what it starts with are behind the
  //      "+", and where it runs is on the strip under the box;
  //   2. the invocation main renders rides Start's hover, not a line of chrome;
  //   3. Start hands the host a confirm plus the typed prompt — and creates
  //      nothing itself;
  //   4. a suggested task types itself into the empty box, and Tab puts its
  //      whole prompt in the box;
  //   5. the skill trigger is the CLI's declared one, and a CLI that declares
  //      none still gets the Skills & MCPs picker, which every launch has;
  //   6. the greeting is the hound and one line, above the box;
  //   7. with no agent CLI installed the surface offers the install route rather
  //      than controls that would fail on click.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })

  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.HTMLTextAreaElement = dom.window.HTMLTextAreaElement
  anyGlobal.MutationObserver = dom.window.MutationObserver
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.FileReader = dom.window.FileReader
  anyGlobal.File = dom.window.File
  const imageDecoding = standInImageDecoding(dom.window)
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  // jsdom has no `CSS`; the skill type-ahead escapes a row id with it to keep
  // the highlighted row in view.
  anyGlobal.CSS = { escape: (value: string) => value.replace(/["\\]/gu, '\\$&') }
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  anyGlobal.ResizeObserver = ResizeObserverStub
  ;(dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub
  dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView(): void {}
  dom.window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  anyGlobal.requestAnimationFrame = (cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(0), 0)
  anyGlobal.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id)

  // What main answers for a preview. The real handler renders through the spawn's
  // own argv renderer; here it stands in so the test can assert the surface SHOWS
  // what main said, verbatim, rather than composing a line of its own.
  const previewCalls: Array<Record<string, unknown>> = []
  const PREVIEW_DISPLAY = 'claude --model claude-opus-5'

  // The mesh the remote-machine tests drive.
  // Reassigned per check.
  let meshConnections: Array<Record<string, unknown>> = []
  let machineBrowse: (connectionId: string) => Record<string, unknown> = () => ({
    connectionId: 'c',
    reachable: true,
    unreachableReason: null,
    unauthorized: false,
    scopes: [],
    workspaces: [],
    gaps: [],
  })

  // Which repository a local folder is; null = no remote.
  let localIdentityAnswer: (folderPath: string) => Record<string, unknown> | null = () => null
  // The picked remote project's checkout facts.
  let machineCheckout: (connectionId: string, workspaceId: string) => Record<string, unknown> = (_c, workspaceId) => ({
    ok: true,
    checkout: {
      workspaceId,
      git: true,
      branch: 'main',
      defaultBranch: 'main',
      branches: [{ name: 'main', current: true }],
      worktrees: [],
    },
  })

  // This computer's machines (Settings › Machines). Empty reads as one
  // machine, which is every platform but a Windows with WSL turned on.
  let hostsAnswer: { hosts: Array<Record<string, unknown>>; wsl: unknown } = { hosts: [], wsl: null }
  const detectCalls: unknown[] = []
  // The CLIs a WSL machine's detection finds there.
  const claudeOnly = {
    'claude-code': { cli: 'claude-code', installed: true, resolvedPath: '/usr/bin/claude', version: '1' },
  }
  let detectAnswer: Record<string, unknown> = claudeOnly

  ;(dom.window as unknown as { api: Record<string, unknown> }).api = {
    platform: 'darwin',
    hostsList: async () => hostsAnswer,
    onHostsChanged: () => () => {},
    pluginsDetectAvailability: async (input: unknown) => {
      detectCalls.push(input)
      return { ok: true, availability: detectAnswer }
    },
    getGitRepoRoot: async () => '/proj',
    meshListConnections: async () => meshConnections,
    // The one list New chat reads machines from, made from the records above.
    environmentsList: async () => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const ssh =
        api.containersEnabled && typeof api.sshEnvironmentsList === 'function'
          ? await (api.sshEnvironmentsList as () => Promise<never[]>)()
          : []
      return environmentsForTest({ hosts: hostsAnswer.hosts as never, ssh, paired: meshConnections as never })
    },
    onEnvironmentsChanged: () => () => {},
    getGitRepositoryIdentity: async (folderPath: string) => localIdentityAnswer(folderPath),
    onMeshEvent: () => () => {},
    defaultWorkspaceParentDir: async () => '/w',
    getPathForFile: () => '/tmp/shot.png',
    saveDroppedImage: async () => '/tmp/shot.png',
    agentLaunchPreview: async (input: Record<string, unknown>) => {
      previewCalls.push(input)
      return {
        ok: true,
        preview: { binary: 'claude', args: PREVIEW_DISPLAY.split(' ').slice(1), display: PREVIEW_DISPLAY },
      }
    },
    // The skill type-ahead reads the picker's inventory; an empty one is enough
    // to prove the trigger opens (and keeps this test off the capability service).
    agentCapabilities: async () => ({
      ok: true,
      support: 'native',
      harnessId: 'claude',
      skills: [
        { id: 'changelog', name: 'changelog', description: 'Write the changelog for a release', source: 'builtin' },
      ],
      diagnostics: [],
    }),
    builtinSkillsList: async () => [
      {
        id: 'changelog',
        name: 'changelog',
        version: '1',
        description: 'Write the changelog for a release',
        targetPolicy: 'all-native',
      },
      {
        id: 'design-system',
        name: 'design-system',
        version: '1',
        description: 'Build UI from the attached design system',
        targetPolicy: 'all-native',
      },
    ],
    workspaceSkillsList: async () => ({ ok: true, skills: [] }),
    // The Skills & MCPs picker's install-on-pick and add-on-pick paths.
    agentSkillAttach: async (input: Record<string, unknown>) => {
      attachCalls.push(input)
      return { ok: true, skillId: input.skillId, targets: [{ path: '.claude/skills/x', status: 'installed' }] }
    },
    mcpSync: async (input: Record<string, unknown>) => {
      syncCalls.push(input)
      if (syncFailure) return { ok: false, message: syncFailure }
      const settings = input.settings as { servers: Record<string, unknown> }
      return {
        ok: true,
        targets: [{ client: 'claude-code', path: '/proj/.mcp.json', serverIds: Object.keys(settings.servers) }],
        issues: [],
      }
    },
  }
  // Each paired machine's Studio, as this window's own client of it reaches
  // it: its projects as `machineBrowse` says them, and a project's checkout as
  // `machineCheckout` does.
  const { fakePairedStudios } = await import('../../../studio/environmentStudio.double')
  const { StudioError } = await import('../../../../../../packages/client-runtime/src/public')
  const { STUDIO_AGENT_SETTINGS_CAPABILITY } = await import('../../../../../../packages/studio-protocol/src/public')
  const pairedStudio = fakePairedStudios((dom.window as unknown as { api: object }).api, {
    'workspaces.list': (_params, connectionId) => {
      const browse = machineBrowse(connectionId)
      const gap = (browse.gaps as Array<{ code: string; message: string }> | undefined)?.[0]
      if (gap) throw new StudioError(gap.code, gap.message)
      return { workspaces: browse.workspaces }
    },
    'workspaces.checkout': (params, connectionId) => {
      const answer = machineCheckout(connectionId, params.workspaceId as string)
      if (answer.ok !== true) throw new StudioError(String(answer.code), String(answer.message))
      return answer.checkout
    },
  })
  // A machine that refuses the pairing, or is away, does not connect at all.
  pairedStudio.refuse = (connectionId) => {
    const browse = machineBrowse(connectionId)
    if (browse.unauthorized === true) return new StudioError('unauthorized', 'That machine refused this pairing.')
    if (browse.reachable === false) return new StudioError('unavailable', String(browse.unreachableReason))
    return null
  }
  Object.assign(agentSetupDouble, (dom.window as unknown as { api: object }).api)
  // The MCP server these checks pick. It is INSTALLED — since the third-party
  // retirement (2026-09-08) there is no catalogue to offer one from, so
  // the picker's rows are the workspace's own servers and nothing else. Its
  // `clients` deliberately do NOT include the launch CLI, because that is what
  // still makes picking it a real write: the pick adds the CLI and syncs the
  // workspace config before the server counts as picked.
  const LINEAR = {
    id: 'linear',
    name: 'Linear',
    description: 'Issues and projects',
    transport: 'http' as const,
    url: 'https://mcp.linear.app/sse',
    enabled: true,
    required: false,
    clients: ['codex'],
    scope: 'workspace' as const,
    source: 'custom' as const,
    riskLevel: 'network' as const,
  }

  const attachCalls: Array<Record<string, unknown>> = []
  const syncCalls: Array<Record<string, unknown>> = []
  let syncFailure: string | null = null

  async function main(): Promise<void> {
    const React = (await import('react')).default
    const { act } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const NewAgentPanel = (await import('./NewAgentPanel')).default
    const { resetRememberedMachineForTests: resetMachine } = await import('./newChatMachines')
    const { resetEnvironmentsForTests } = await import('../../../hooks/useEnvironments')
    const resetRememberedMachineForTests = () => {
      resetMachine()
      resetEnvironmentsForTests()
    }
    const { useWorkspaceStore } = await import('../../../store/workspaceStore')
    const { projectHue } = await import('../../../utils/projectColor')
    const { useToastStore } = await import('../../../store/toastStore')
    const { __resetCliPermissionPresetsForTest, storedCliPermissionPreset, resolveCliPermissionPreset } =
      await import('../../ui/cliPermissionPresets')

    let failures = 0
    // Every mounted harness, so a check that throws before its own unmount
    // cannot leave a stale panel (and its open popovers) in the document for
    // the next check to query.
    const liveViews = new Set<{ unmount: () => void }>()
    const check = async (name: string, fn: () => Promise<void>): Promise<void> => {
      try {
        await fn()
        console.log(`ok - ${name}`)
      } catch (error) {
        failures += 1
        console.error(`not ok - ${name}`)
        console.error(error)
      } finally {
        for (const view of [...liveViews]) view.unmount()
      }
    }

    // `models` is what each CLI reported about itself, by CLI id: a manifest
    // names no models, so the picker's rows come from here.
    const seedStore = (
      options: {
        plugins?: unknown[]
        models?: Record<string, Array<{ id: string; label?: string; supportsFastMode?: boolean }>>
      } = {},
    ): void => {
      // Permissions are remembered per CLI, in the store's launch-settings read
      // model, which would otherwise carry a preset from one check into the next.
      __resetCliPermissionPresetsForTest()
      const plugins = options.plugins ?? [
        {
          id: 'claude-code',
          displayName: 'Claude Code',
          source: 'bundled',
          version: 1,
          binary: 'claude',
          resumeSession: true,
          sessionIdFromCaller: true,
          reasoningSelection: { levels: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] },
          skillIntegration: {
            support: 'native',
            harnessId: 'claude',
            installTargets: [],
            invocation: { explicitTemplate: '/{{skillId}}', nativeSlashCommand: true, mentionPrefix: '/' },
          },
        },
      ]
      useWorkspaceStore.setState({
        workspaces: [
          {
            ...useWorkspaceStore.getState().workspaces[0],
            id: 'ws-1',
            name: 'builddog',
            folderPath: '/proj',
            mode: 'standard',
            agents: {},
            layoutModel: undefined,
          },
        ] as never,
        activeWorkspaceId: 'ws-1',
        pluginCatalogEntries: plugins as never,
        pluginCatalogStatus: 'ready' as never,
        appSettings: {
          ...useWorkspaceStore.getState().appSettings,
          mcp: { syncEnabled: true, servers: { linear: { ...LINEAR } } },
          // Engine picks persist on the store; a check that opens the picker
          // would otherwise leave its remembered engine for the next one.
          lastSelectedCli: 'claude-code',
          lastSelectedAgentModel: null,
          cliModelCatalog: Object.fromEntries(
            Object.entries(options.models ?? {}).map(([cli, models]) => [
              cli,
              {
                models: models.map(({ id, label, supportsFastMode }) => ({
                  id,
                  ...(label ? { displayName: label } : {}),
                  ...(supportsFastMode ? { supportsFastMode } : {}),
                })),
                fetchedAt: '2026-01-01T00:00:00Z',
                source: 'argv-probe',
              },
            ]),
          ),
        },
      } as never)
    }

    type Harness = {
      container: HTMLElement
      unmount: () => void
      launches: Array<Record<string, unknown>>
      closed: () => number
      text: () => string
      find: (predicate: (el: HTMLElement) => boolean) => HTMLElement | undefined
      /** The same panel given new props, as its host re-renders it (a project picked, say). */
      rerender: (next: Record<string, unknown>) => Promise<void>
    }

    const render = async (props: Record<string, unknown> = {}): Promise<Harness> => {
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      const launches: Array<Record<string, unknown>> = []
      let closes = 0
      let given = props
      const draw = () =>
        root.render(
          React.createElement(NewAgentPanel, {
            workspaceId: 'ws-1',
            initialSelection: { kind: 'general' },
            permissionPreset: 'none',
            onLaunch: (launch: Record<string, unknown>) => launches.push(launch),
            onClose: () => {
              closes += 1
            },
            ...given,
          } as never),
        )
      await act(async () => {
        draw()
      })
      // Let the preview IPC and the git-repo probe settle.
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
      const harness: Harness = {
        container,
        unmount: () => {
          liveViews.delete(harness)
          act(() => root.unmount())
          container.remove()
        },
        launches,
        closed: () => closes,
        text: () => container.textContent ?? '',
        find: (predicate) =>
          [...container.querySelectorAll('button, span, p')].find((el) => predicate(el as HTMLElement)) as
            HTMLElement | undefined,
        rerender: async (next) => {
          given = { ...given, ...next }
          await act(async () => {
            draw()
          })
        },
      }
      liveViews.add(harness)
      return harness
    }

    // The "+" menu, and a Start as choice picked from it.
    const openOptions = async (view: Harness): Promise<Element | null> => {
      const plus = view.container.querySelector<HTMLElement>('button[aria-label="Options"]')
      await act(async () => {
        plus!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      return dom.window.document.querySelector('[aria-label="Options"][role="menu"]')
    }
    // Is the skills picker offered: a row of the "+" menu.
    const skillsOffered = async (view: Harness): Promise<boolean> => {
      const menu = await openOptions(view)
      const offered = (menu?.textContent ?? '').includes('Skills, plugins & MCPs')
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      return offered
    }
    // Open the skills picker from its row of the "+" menu; it opens on the "+".
    const openSkills = async (view: Harness): Promise<void> => {
      const menu = await openOptions(view)
      const row = [...(menu?.querySelectorAll<HTMLElement>('[data-menu-item="true"]') ?? [])].find((item) =>
        (item.textContent ?? '').includes('Skills, plugins & MCPs'),
      )
      assert.ok(row, 'the "+" offers skills, plugins and MCPs')
      await act(async () => {
        row!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    }
    const pickKind = async (view: Harness, kind: 'conversation' | 'general' | 'terminal'): Promise<void> => {
      const menu = await openOptions(view)
      const tile = menu?.querySelector<HTMLElement>(`[data-start-as="${kind}"]`)
      assert.ok(tile, `the "+" offers ${kind}`)
      await act(async () => {
        tile!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }

    // 1. The row carries the usual decisions; the rare ones are behind the "+".
    await check('the row shows engine and access, and hides the rest behind ⋯', async () => {
      seedStore()
      previewCalls.length = 0
      const view = await render()
      const text = view.text()

      // The PROJECT folder, not the workspace name: a solo-chat workspace is
      // called things like "new chat panel", which says nothing about where the
      // agent runs. The fixture names them differently on purpose.
      assert.ok(text.includes('proj'), 'the scope line names the folder the agent will run in')
      assert.ok(!text.includes('builddog'), 'and not the workspace’s own name')
      // Permissions used to stand beside the engine as their own chip. They are a
      // property of the runtime the row names, so they moved INSIDE the model
      // picker (owner, 2026-09-05) and are remembered per CLI — the row itself
      // no longer carries the value.
      assert.ok(!text.includes('Own settings'), 'access is not a second chip on the row')
      assert.ok(
        [...view.container.querySelectorAll('button')].some((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
        ),
        'the engine chip is the one control the row spends on the runtime',
      )
      assert.ok(
        view.container.querySelector('button[aria-label="Options"][aria-haspopup="menu"]'),
        'the "+" that opens the options is there',
      )
      assert.ok(!text.includes('⋯'), 'and the ⋯ menu it replaced is gone')

      // Worktree sits in the context strip under the box, off until turned on.
      const strip = view.container.querySelector('[data-composer-strip]')
      const worktreeChip = strip?.querySelector('[data-worktree-chip]')
      assert.equal(worktreeChip?.getAttribute('data-worktree-chip'), 'off', 'worktree is on the strip, and off')
      assert.ok((strip?.textContent ?? '').includes('No worktree'), 'and says so')
      assert.ok(!text.includes('+ Skill') && !text.includes('+ Connector'), 'the two old chips are gone')
      assert.ok(!/debug/i.test(text), 'and Debug Mode is gone entirely')

      // The command line is not printed under the box any more.
      assert.ok(!text.includes(PREVIEW_DISPLAY), 'the invocation is not a line of chrome')

      // It rides Start's hover, and it is main's answer verbatim.
      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Start agent',
      )
      assert.ok(start, 'the launch control is there, named for what it does')
      assert.equal(start?.textContent?.trim(), '', 'a small round send with an arrow, and no word')
      assert.ok(start?.querySelector('svg'), 'its arrow')
      assert.match(start?.className ?? '', /radius-pill/, 'round')
      // Real focus, not a synthetic 'focus' event: React binds onFocus to focusin,
      // which is also what a Tab press produces — the path this must work on.
      await act(async () => {
        ;(start as HTMLElement).focus()
      })
      const tooltip = dom.window.document.querySelector('[role="tooltip"]')
      assert.ok(tooltip, 'focusing Start opens its tip — keyboard reaches it, not only the pointer')
      assert.ok(
        (tooltip?.textContent ?? '').includes(PREVIEW_DISPLAY),
        `the tip is main's own line; got: ${tooltip?.textContent}`,
      )

      assert.equal(previewCalls.length >= 1, true, 'the surface asked main rather than composing the line itself')
      assert.equal(previewCalls[0]?.cli, 'claude-code', 'it asked about the selected agent’s CLI')
      assert.equal(
        previewCalls[0]?.cliPermissionPreset,
        'none',
        'and forwarded the approval preset, so the line moves when the chip does',
      )

      view.unmount()

      // Bypass is the value that removes a safeguard, so it is the one that also
      // changes colour rather than only its text.
      const bypassed = await render({ permissionPreset: 'bypass' })
      // The presets are an inline strip on the picker's one trailing row now, so
      // opening the engine is what reveals them — all four, no menu to open.
      const engine = [...bypassed.container.querySelectorAll('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
      )
      await act(async () => {
        engine!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const chip = [...dom.window.document.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Permissions: Bypass permissions',
      )
      assert.ok(chip, 'the permission chip is named for the preset it carries')
      assert.ok((chip?.textContent ?? '').includes('Bypass'), 'and reads Bypass when that is the preset')
      // Bypass is the value that removes a safeguard, so it is the one that also
      // changes colour rather than only its text. The chip carries that colour as
      // the kit's `tint` — an ink plus a 12%-of-the-same ground, applied inline so
      // it cannot meet the variant's own `bg-`/`hover:bg-` at equal specificity —
      // so the tone reads from the style attribute rather than the class list.
      assert.ok(
        (chip?.getAttribute('style') ?? '').includes('--tone-warn'),
        'and wears the warn tone, not the ordinary accent',
      )
      // The two settings about the row above are the same kind of control, on the
      // same line: effort first, permissions to its right (owner, 2026-09-05).
      const trailing = [...dom.window.document.querySelectorAll('button')].filter((button) => {
        const name = button.getAttribute('aria-label') ?? ''
        return name.startsWith('Permissions: ') || name.startsWith('Reasoning effort: ')
      })
      assert.deepEqual(
        trailing.map((button) => (button.getAttribute('aria-label') ?? '').split(':')[0]),
        ['Reasoning effort', 'Permissions'],
        'effort on the left, permissions on the right, in one row',
      )
      // Each chip is a Popover trigger, so it sits inside that Popover's own
      // wrapper; the row is the grandparent. Compared as a BOOLEAN, never as the
      // nodes themselves — a failed assert on two DOM elements makes Node
      // serialise both trees for its diff, which exhausts memory and kills the
      // runner instead of printing a failure.
      const rowOf = (button: Element | undefined) => button?.parentElement?.parentElement
      assert.ok(
        trailing.length === 2 && rowOf(trailing[0]) !== undefined && rowOf(trailing[0]) === rowOf(trailing[1]),
        'and they share one row, rather than sitting on two stacked bands',
      )
      bypassed.unmount()
    })

    // 1b. The "+" holds how the launch starts and what it starts with (owner
    //     ruling 2026-10-04), and replaces the ⋯ menu and the Chat | Scheduled
    //     agent switch above the box.
    await check('the "+" menu holds the start choice and the options', async () => {
      seedStore()
      const view = await render()
      const menu = await openOptions(view)
      assert.ok(menu, 'the "+" opens a menu')
      const kinds = [...(menu?.querySelectorAll<HTMLElement>('[data-start-as]') ?? [])].map((tile) =>
        tile.getAttribute('data-start-as'),
      )
      assert.deepEqual(kinds, ['conversation', 'general', 'terminal'], 'Conversation, Terminal agent, Terminal')
      const menuText = menu?.textContent ?? ''
      // The tiles say what a chat starts as, with no heading over them.
      assert.ok(!menuText.includes('Start as'))
      assert.ok(menuText.includes('Conversation') && menuText.includes('Terminal agent'))
      assert.ok(menuText.includes('Attach files'), 'attach files is an option')
      assert.ok(menuText.includes('Skills, plugins & MCPs'), 'the skills picker moved here from the row')
      assert.ok(!menuText.includes('Worktree'), 'worktree is the strip’s, not the menu’s')
      assert.ok(!/debug/i.test(menuText), 'Debug Mode is gone')
      view.unmount()
    })

    // 1c. Worktree is a switch that can be named: the glyph turns it on with a
    //     name made up at start, and typing a name turns it on with that name.
    await check('worktree is a switch on the strip, and can be named while on', async () => {
      seedStore()
      const view = await render()
      const chip = () => view.container.querySelector('[data-worktree-chip]')
      const glyph = () =>
        [...view.container.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === 'Run in a worktree',
        )
      assert.equal(chip()?.getAttribute('data-worktree-chip'), 'off')
      await act(async () => {
        glyph()!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(chip()?.getAttribute('data-worktree-chip'), 'on', 'the glyph turns it on')
      const name = chip()!.querySelector('input')!
      assert.equal(name.getAttribute('placeholder'), 'auto-named', 'with a name made up at start')
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(name, 'fix-login')
        name.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
      assert.equal(chip()?.querySelector('input')?.value, 'fix-login', 'and takes a name of the person’s own')
      const strip = view.container.querySelector('[data-composer-strip]')
      assert.ok((strip?.textContent ?? '').includes('Worktree'), 'the switch reads Worktree while on')
      const on = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Run in a worktree',
      )
      assert.equal(on?.getAttribute('aria-pressed'), 'true', 'the same switch, pressed')
      await act(async () => {
        on!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(chip()?.getAttribute('data-worktree-chip'), 'off', 'pressed again, it is off')
      view.unmount()
    })

    // 1d. The New chat door (the surface with a parked draft) opens with the
    //     worktree on: a chat runs in a worktree of its own unless the person
    //     turns it off. The pane's "+" (no draft) still opens with it off,
    //     which 1c covers.
    await check('the New chat door opens with the worktree on, and the launch carries it', async () => {
      seedStore()
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      writeNewChatDraft('win-1', { prompt: 'fix the login redirect', folderPath: '/w/app' })
      const view = await render({ draftKey: 'win-1' })
      const chip = view.container.querySelector('[data-worktree-chip]')
      assert.equal(chip?.getAttribute('data-worktree-chip'), 'on', 'the door starts in a worktree')
      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Start agent',
      )
      await act(async () => {
        start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.deepEqual(view.launches[0]?.worktree, { name: '' }, 'with a name made up at start')
      view.unmount()
      resetNewChatDraftsForTests()
    })

    // 1e. Outside a git repository the chip is not offered, so the worktree the
    //     door starts with is dropped from the launch: carried, it would fail
    //     to be made and keep the chat from starting at all.
    await check('outside a git repository the door launches with no worktree', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const gitRepoRoot = api.getGitRepoRoot
      api.getGitRepoRoot = async () => null
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      writeNewChatDraft('win-1', { prompt: 'tidy the notes', folderPath: '/w/notes' })
      try {
        const view = await render({ draftKey: 'win-1' })
        assert.equal(view.container.querySelector('[data-worktree-chip]'), null, 'no chip outside a repository')
        const start = [...view.container.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === 'Start agent',
        )
        await act(async () => {
          start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        assert.equal(view.launches.length, 1, 'the chat still starts')
        assert.equal('worktree' in view.launches[0]!, false, 'with no worktree on it')
        view.unmount()
      } finally {
        api.getGitRepoRoot = gitRepoRoot
        resetNewChatDraftsForTests()
      }
    })

    // 1f. The door opens the switch where it was last left in the project
    //     (owner ruling 2026-12-03): off in a project where it was turned off,
    //     on in every other. Turning it is remembered for the project's next
    //     new chats; a parked draft keeps its own position.
    const rememberWorktree = (remembered: Record<string, boolean>) => {
      useWorkspaceStore.setState({
        appSettings: { ...useWorkspaceStore.getState().appSettings, projectNewChatWorktree: remembered },
      } as never)
    }
    const worktreeChip = (view: Harness) =>
      view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip')
    const worktreeSwitch = (view: Harness) =>
      [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Run in a worktree',
      )

    await check('the New chat door opens the worktree switch where its project last left it', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({ '/w/app': false })
      try {
        const offHere = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        assert.equal(worktreeChip(offHere), 'off', 'a project where it was turned off opens with No worktree')
        assert.ok((offHere.container.textContent ?? '').includes('No worktree'), 'and says so on the switch')
        offHere.unmount()
        resetNewChatDraftsForTests()
        const onThere = await render({ draftKey: 'win-mem', folderPath: '/w/site' })
        assert.equal(worktreeChip(onThere), 'on', 'every other project opens with it on')
        onThere.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    await check('turning the switch in New chat is remembered for the project, and naming it is not', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({})
      newChatMemory.writes.length = 0
      try {
        const view = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        assert.equal(worktreeChip(view), 'on')
        await act(async () => {
          worktreeSwitch(view)!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        assert.equal(worktreeChip(view), 'off')
        assert.deepEqual(
          newChatMemory.writes,
          [{ route: 'local', folder: '/w/app', worktree: false }],
          'the project is remembered off, on this machine',
        )
        // This machine's launch settings now say so, and the switch stays
        // where the person put it.
        rememberWorktree({ '/w/app': false })
        await act(async () => {
          worktreeSwitch(view)!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        const name = view.container.querySelector<HTMLInputElement>('[data-worktree-chip] input')!
        await act(async () => {
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(name, 'fix-login')
          name.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        })
        assert.equal(worktreeChip(view), 'on', 'the memory moving under it does not turn the switch back')
        assert.deepEqual(
          newChatMemory.writes.map((write) => write.worktree),
          [false, true],
          'turned back on is remembered; a name typed is not a turn',
        )
        view.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    await check('a parked draft keeps its own worktree position over the project’s memory', async () => {
      seedStore()
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({ '/w/app': false })
      writeNewChatDraft('win-mem', { prompt: 'fix the login redirect', folderPath: '/w/app', worktreeName: '' })
      try {
        const view = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        assert.equal(worktreeChip(view), 'on', 'the draft was left on, so it opens on')
        view.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    await check('a draft of nothing but defaults follows the project’s memory, not its own switch', async () => {
      seedStore()
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({ '/w/app': false })
      // The door was only stepped off: the write-through parked its switch, on.
      writeNewChatDraft('win-mem', { folderPath: '/w/app', worktreeName: '' })
      try {
        const view = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        assert.equal(worktreeChip(view), 'off', 'the project was turned off since, elsewhere')
        view.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    await check('a worktree name typed is the person’s own, and memory arriving later keeps it', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({})
      newChatMemory.writes.length = 0
      try {
        const view = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        const name = view.container.querySelector<HTMLInputElement>('[data-worktree-chip] input')!
        await act(async () => {
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(name, 'fix-login')
          name.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        })
        await act(async () => {
          rememberWorktree({ '/w/app': false })
        })
        assert.equal(worktreeChip(view), 'on')
        assert.equal(view.container.querySelector<HTMLInputElement>('[data-worktree-chip] input')?.value, 'fix-login')
        assert.deepEqual(newChatMemory.writes, [], 'and a name is not remembered')
        view.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    await check('this machine’s memory arriving after the door opened moves a switch nobody turned', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      rememberWorktree({})
      try {
        const view = await render({ draftKey: 'win-mem', folderPath: '/w/app' })
        assert.equal(worktreeChip(view), 'on')
        await act(async () => {
          rememberWorktree({ '/w/app': false })
        })
        assert.equal(worktreeChip(view), 'off', 'the launch settings came in after the door, as at a window’s start')
        view.unmount()
      } finally {
        rememberWorktree({})
        resetNewChatDraftsForTests()
      }
    })

    // 2b. Picking a plain Terminal drops every CLI-shaped control: a shell
    //     launches no CLI, so it shows no model, no permission flag and no
    //     command line.
    await check('a plain terminal launch shows no CLI chrome', async () => {
      seedStore()
      const view = await render()
      await pickKind(view, 'terminal')

      const text = view.text()
      // A shell launches nothing that reads a permission flag or a model, so it
      // shows neither — and the engine chip that opens the picker holding both
      // is gone with them.
      assert.ok(!text.includes('Opus'), 'no model')
      assert.ok(
        ![...view.container.querySelectorAll('button')].some((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
        ),
        'and no engine chip, so no way to a permission preset a shell would ignore',
      )

      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Open terminal',
      )
      // Picking Terminal hands focus to Open terminal a frame later. Wait for
      // that hand-off rather than racing it: if it lands after the Tab below
      // (as it did on a loaded machine), the button is already focused, the
      // Tab's `.focus()` is a no-op, and no keyboard focus ever reaches it.
      for (let frame = 0; frame < 200 && dom.window.document.activeElement !== start; frame += 1) {
        await act(async () => {
          await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
        })
      }
      assert.equal(dom.window.document.activeElement, start, 'picking Terminal hands focus to Open terminal')
      // Step off it, so the Tab below is a real focus change.
      await act(async () => {
        ;(start as HTMLElement).blur()
      })
      // Tabbed to, as a keyboard user reaches it: a tooltip answers
      // `:focus-visible`, and focus with no key behind it is not that.
      await act(async () => {
        dom.window.document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
        ;(start as HTMLElement).focus()
      })
      const tip = dom.window.document.querySelector('[role="tooltip"]')
      assert.ok(
        (tip?.textContent ?? '').includes('shell'),
        `it says what it opens instead of a command; got: ${tip?.textContent}`,
      )

      // A shell runs nothing on your behalf: no suggested tasks, and no text
      // field turned off — the box is the shell's prompt, and the whole line
      // opens it.
      assert.equal(view.container.querySelector('[data-composer-suggestion]'), null, 'no suggestions for a plain shell')
      assert.equal(view.container.querySelector('.cm-content'), null, 'and no prompt to type into')
      const promptLine = view.container.querySelector('[data-terminal-launch-prompt]')
      assert.ok(promptLine?.querySelector('.terminal-launch-caret'), 'the box draws a shell prompt with its caret')
      assert.equal(start?.textContent?.trim(), 'Open terminal', 'and the send says what it does in words')

      // The choice is a tag beside the "+", and its × goes back to a conversation;
      // the "+" still offers the terminal agent.
      const tag = [...view.container.querySelectorAll('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Start as a conversation instead of terminal'),
      )
      assert.ok(tag, 'Terminal is a removable tag beside the "+"')
      await pickKind(view, 'general')
      assert.ok(
        [...view.container.querySelectorAll('button')].some((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
        ),
        'picking Terminal agent brings the engine chip — and the permission control inside it — back',
      )
      assert.equal(composerDisabled(composerField(view.container)), false, 'and the prompt is typeable again')
      assert.ok(
        composerField(view.container).getAttribute('aria-description')?.includes('Tab'),
        'and the suggested tasks return',
      )
      view.unmount()
    })

    // 2b-ii. The kind of launch is chosen in the "+" menu's Start as tiles.
    const chatEngineChip = (view: Harness): HTMLElement | undefined =>
      [...view.container.querySelectorAll<HTMLElement>('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
      )

    await check('the "+" is the one place the kind is chosen, and a non-default kind is a tag', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' } })
      assert.equal(view.container.querySelector('[role="radiogroup"]'), null, 'no switch above the box')
      assert.ok(!view.text().includes("What's up"), 'the old greeting is gone')
      const menu = await openOptions(view)
      const checked = menu?.querySelector('[data-start-as][aria-checked="true"]')
      assert.equal(checked?.getAttribute('data-start-as'), 'conversation', 'Conversation is the default')
      assert.equal(checked?.getAttribute('role'), 'menuitemradio')
      await act(async () => {
        ;(menu?.querySelector('[data-start-as="general"]') as HTMLElement).click()
      })
      assert.ok(view.text().includes('Terminal agent'), 'the choice rises as a tag')
      assert.match(
        composerPlaceholder(composerField(view.container)) ?? '',
        /terminal you can take over/,
        'and the prompt says where it runs',
      )
      view.unmount()
    })

    await check(
      'Chat agent is the same launcher: the shared picker, narrowed to CLIs with a chat runtime',
      async () => {
        seedStore({
          plugins: [
            {
              id: 'claude-code',
              displayName: 'Claude Code',
              source: 'bundled',
              version: 1,
              binary: 'claude',
              modelSelection: { allowCustomId: false },
              reasoningSelection: { levels: [{ id: 'low' }, { id: 'high' }] },
            },
            { id: 'acme-cli', displayName: 'Acme CLI', source: 'bundled', version: 1, binary: 'acme' },
          ],
          models: { 'claude-code': [{ id: 'opus[1m]', label: 'Opus (latest, 1M context)' }] },
        })
        useWorkspaceStore.setState({
          appSettings: {
            ...useWorkspaceStore.getState().appSettings,
            lastSelectedCli: 'claude-code',
            lastSelectedAgentModel: { cli: 'claude-code', model: 'opus[1m]' },
          },
        } as never)
        const view = await render()
        await pickKind(view, 'conversation')
        assert.equal(view.container.querySelector('[aria-label="Chat models"]'), null, 'no model roster list')
        const chip = chatEngineChip(view)
        assert.ok(chip, 'the same engine chip the terminal agent wears')
        assert.equal(chip!.getAttribute('aria-label'), 'Engine: Opus (latest, 1M context)')
        await act(async () => {
          chip!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        const rail = dom.window.document.querySelector('[role="radiogroup"][aria-label="Provider"]')
        const railLabels = [...(rail?.querySelectorAll('[role="radio"]') ?? [])].map((radio) =>
          radio.getAttribute('aria-label'),
        )
        assert.deepEqual(railLabels, ['Claude Code'], 'a CLI with no chat runtime is not on the rail')
        assert.ok(
          dom.window.document.querySelector('[aria-label^="Permissions:"]'),
          'the permission control sits in the picker, as for a terminal agent',
        )
        view.unmount()

        // With the terminal Agent chosen, every installed CLI is on the rail.
        const agentView = await render()
        await act(async () => {
          chatEngineChip(agentView)!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        const agentRail = dom.window.document.querySelector('[role="radiogroup"][aria-label="Provider"]')
        assert.equal(agentRail?.querySelectorAll('[role="radio"]').length, 2)
        agentView.unmount()
      },
    )

    await check('Enter in the Chat agent launcher starts the chat on what was typed', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' } })
      const field = composerField(view.container)
      await act(async () => {
        typeIntoComposer(field, 'hi')
      })
      await act(async () => {
        field.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })
      assert.equal(view.launches.length, 1, 'one Enter, one launch')
      const launch = view.launches[0]!
      assert.equal(launch.kind, 'conversation')
      assert.equal(launch.prompt, 'hi', 'the typed text rides the launch as the first message')
      assert.equal(launch.cli, 'claude-code')
      assert.deepEqual(
        launch.provider,
        { providerId: 'claude-agent', modelId: 'default', modelLabel: 'Claude Code' },
        'the picked CLI maps onto its conversation provider; its own default model asks for none',
      )
      view.unmount()
    })

    await check('the prompt carries no caret, chat or CLI: the box is one composer', async () => {
      const caret = (view: Awaited<ReturnType<typeof render>>) =>
        composerField(view.container).closest('[data-composer-field]')!.parentElement!.querySelector(':scope > svg')
      seedStore()
      const cliView = await render({ initialSelection: { kind: 'general' } })
      assert.equal(caret(cliView), null)
      cliView.unmount()
    })

    await check('with no CLI that can run as a chat, Chat agent offers the install route', async () => {
      seedStore({
        plugins: [{ id: 'acme-cli', displayName: 'Acme CLI', source: 'bundled', version: 1, binary: 'acme' }],
      })
      const view = await render({ initialSelection: { kind: 'conversation' } })
      assert.ok(view.text().includes('No agent on this machine can run as a chat.'))
      assert.ok(
        view.container.querySelector('[data-new-chat-composer]')?.classList.contains('hidden'),
        'and hides the prompt that cannot run',
      )
      view.unmount()
    })

    await check('a workspace that cannot host a chat drops Conversation', async () => {
      seedStore()
      const view = await render({ conversationWorkspaceSupported: false })
      const menu = await openOptions(view)
      assert.equal(menu?.querySelector('[data-start-as="conversation"]') ?? null, null)
      view.unmount()
    })

    // 2c. There is always a way out. The tab host has its tab's ×; the door host
    //     has none, so the surface carries the control — and Escape cancels from
    //     anywhere on it, not only from the prompt field.
    await check('the surface can always be cancelled', async () => {
      seedStore()

      // Escape from a control that is not the prompt.
      const view = await render()
      const chip = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Options',
      )
      await act(async () => {
        ;(chip as HTMLElement).focus()
        // Where the browser sends a key: to whatever holds the focus.
        chip!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      assert.equal(view.closed(), 1, 'Escape cancels from anywhere on the surface')
      view.unmount()

      // The door host draws its own close control, because it has no tab.
      const withButton = await render({ showCloseButton: true })
      const close = [...withButton.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Cancel',
      )
      assert.ok(close, 'a hosted surface with no tab carries its own way out')
      await act(async () => {
        close!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(withButton.closed(), 1, 'and it cancels')
      withButton.unmount()

      // The tab host does NOT draw one — its tab already closes it.
      const tabHosted = await render()
      assert.ok(
        ![...tabHosted.container.querySelectorAll('button')].some(
          (button) => button.getAttribute('aria-label') === 'Cancel',
        ),
        'the tab host relies on its tab, and draws no second control',
      )
      tabHosted.unmount()
    })

    // 3. Start hands the host a confirm plus the prompt, and creates nothing.
    await check('Start reports the launch to the host with the typed prompt', async () => {
      seedStore()
      const view = await render()
      const textarea = composerField(view.container)

      await act(async () => {
        typeIntoComposer(textarea, 'review the auth flow')
      })

      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Start agent',
      )
      assert.ok(start, 'the primary action is named for what it does')
      await act(async () => {
        start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })

      assert.equal(view.launches.length, 1, 'exactly one launch was reported')
      assert.equal(view.launches[0]?.prompt, 'review the auth flow', 'carrying what was typed')
      assert.equal(view.launches[0]?.kind, 'general', 'and which agent was chosen')
      assert.equal(
        'model' in (view.launches[0] ?? {}),
        true,
        'the confirm always names the model, even when it is the CLI’s own default',
      )
      assert.equal(
        view.launches[0]?.model,
        null,
        'and with no pick that name is null — not an omitted field the host would re-read',
      )
      assert.equal('reasoning' in (view.launches[0] ?? {}), true, 'and it always names the effort, for the same reason')
      assert.equal(view.launches[0]?.reasoning, null, 'with no pick that is the CLI’s own default too')
      view.unmount()
    })

    // Codex with no `--model` launches Astra. The chip’s pick has to ride Start,
    // not a later re-read of the remembered defaults (which can miss in the same
    // turn and leave the flag off).
    await check('picking a catalog model puts that id on Start, not the CLI’s own default', async () => {
      seedStore({
        plugins: [
          {
            id: 'claude-code',
            displayName: 'Claude Code',
            source: 'bundled',
            version: 1,
            binary: 'claude',
            resumeSession: true,
            sessionIdFromCaller: true,
            modelSelection: { allowCustomId: true },
            reasoningSelection: { levels: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] },
            skillIntegration: {
              support: 'native',
              harnessId: 'claude',
              installTargets: [],
              invocation: { explicitTemplate: '/{{skillId}}', nativeSlashCommand: true, mentionPrefix: '/' },
            },
            permissionModes: bundledPermissionModes('claude-code'),
          },
          {
            id: 'codex',
            displayName: 'Codex',
            source: 'bundled',
            version: 1,
            binary: 'codex',
            resumeSession: true,
            sessionIdFromCaller: true,
            permissionModes: bundledPermissionModes('codex'),
            modelSelection: { allowCustomId: true },
            reasoningSelection: { levels: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }], default: 'medium' },
            skillIntegration: {
              support: 'native',
              harnessId: 'codex',
              installTargets: [],
              invocation: { explicitTemplate: '${{skillId}}', nativeSlashCommand: false },
            },
          },
        ],
        models: {
          'claude-code': [{ id: 'claude-opus-5', label: 'Opus 5' }],
          codex: [
            { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
            { id: 'gpt-6-astra', label: 'GPT-6-Astra' },
          ],
        },
      })
      const view = await render({ permissionPreset: 'bypass' })
      const engine = [...view.container.querySelectorAll('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
      )
      await act(async () => {
        engine!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const codexTab = [...dom.window.document.querySelectorAll('button')].find(
        (button) => button.getAttribute('role') === 'radio' && button.getAttribute('aria-label') === 'Codex',
      )
      assert.ok(codexTab, 'Codex is on the runtime rail')
      assert.ok(
        dom.window.document.querySelector('[aria-label="Permissions: Bypass permissions"]'),
        'Claude names its bypass preset',
      )
      await act(async () => {
        codexTab!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.ok(
        dom.window.document.querySelector('[aria-label="Permissions: YOLO"]'),
        'switching to Codex updates the permission chip',
      )
      assert.equal(
        dom.window.document.querySelector('[aria-label="Permissions: Bypass permissions"]'),
        null,
        'the previous runtime label is gone',
      )
      const sol = [...dom.window.document.querySelectorAll('[data-model-row="true"]')].find((row) =>
        (row.textContent ?? '').includes('GPT-5.6 Sol'),
      )
      assert.ok(sol, 'the Sol row is in the picker')
      await act(async () => {
        sol!.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
      })
      const permissions = dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Permissions: YOLO"]')!
      await act(async () => permissions.click())
      const noFlag = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]')].find(
        (row) => row.textContent?.startsWith('Own settings'),
      )!
      await act(async () => noFlag.click())
      assert.equal(storedCliPermissionPreset('codex'), 'none', 'the highlighted model’s CLI owns the choice')
      assert.equal(storedCliPermissionPreset('claude-code'), undefined, 'the previous runtime is untouched')
      await act(async () => {
        sol!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Start agent',
      )
      await act(async () => {
        start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(view.launches.length, 1, 'exactly one launch')
      assert.equal(view.launches[0]?.cli, 'codex', 'on the runtime that owned the row')
      assert.equal(view.launches[0]?.model, 'gpt-5.6-sol', 'carrying the id the chip named, not the CLI’s own default')
      assert.equal(
        resolveCliPermissionPreset(String(view.launches[0]?.cli), 'bypass'),
        'none',
        'the launch host resolves the launched CLI’s permission choice',
      )
      assert.equal('reasoning' in (view.launches[0] ?? {}), true, 'and the effort rides the same confirm')
      view.unmount()
    })

    // The picker opens on the setups that chats were last started with, and one
    // click there is the whole choice.
    await check('a recent setup is applied whole in one click, and one that is not offered is not shown', async () => {
      const plugin = (id: string, displayName: string) => ({
        id,
        displayName,
        source: 'bundled',
        version: 1,
        binary: id,
        resumeSession: true,
        sessionIdFromCaller: true,
        modelSelection: { allowCustomId: true },
        permissionModes: bundledPermissionModes(id),
        reasoningSelection: {
          levels: [
            { id: 'low', label: 'Low' },
            { id: 'high', label: 'High' },
          ],
        },
      })
      seedStore({
        plugins: [plugin('claude-code', 'Claude Code'), plugin('codex', 'Codex')],
        models: {
          'claude-code': [{ id: 'claude-opus-5', label: 'Opus 5' }],
          codex: [{ id: 'gpt-5.5', label: 'GPT-5.5', supportsFastMode: true }],
        },
      })
      const setup = { cli: 'codex', model: 'gpt-5.5', reasoning: 'high', fast: true, preset: 'bypass', mode: null }
      dom.window.localStorage.setItem(
        'builddog.recent-setups',
        JSON.stringify([
          { ...setup, cli: 'grok', model: null },
          { ...setup, model: 'gpt-gone' },
          { ...setup, mode: 'not-a-mode' },
          setup,
        ]),
      )
      try {
        const view = await render({ initialSelection: { kind: 'conversation' }, permissionPreset: 'manual' })
        const engine = () =>
          [...view.container.querySelectorAll('button')].find((button) =>
            (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
          )!
        await act(async () => engine().click())
        const rail = [...dom.window.document.querySelectorAll('[data-model-picker] [role="radio"]')]
        assert.deepEqual(
          rail.map((entry) => entry.getAttribute('aria-label')),
          ['Recent', 'Codex', 'Claude Code'],
          'the CLI used last leads the rail',
        )
        const rows = [...dom.window.document.querySelectorAll<HTMLElement>('[data-model-row="true"]')]
        assert.equal(rows.length, 1)
        assert.match(rows[0]!.textContent ?? '', /^GPT-5\.5High · Fast · YOLO/)
        await act(async () => rows[0]!.click())
        assert.equal(dom.window.document.querySelector('[data-model-picker]'), null, 'the picker closed')
        assert.equal(dom.window.document.activeElement, engine(), 'and the focus is back on its trigger')
        assert.equal(engine().textContent, 'GPT-5.5· high· Fast')
        assert.equal(storedCliPermissionPreset('codex'), 'bypass')

        await act(async () => engine().click())
        assert.equal(
          dom.window.document.querySelector('[data-model-row="true"]')?.getAttribute('aria-selected'),
          'true',
          'the setup in use is the selected one',
        )
        view.unmount()

        const terminal = await render({ initialSelection: { kind: 'general' }, permissionPreset: 'manual' })
        await act(async () =>
          [...terminal.container.querySelectorAll('button')]
            .find((button) => (button.getAttribute('aria-label') ?? '').startsWith('Engine: '))!
            .click(),
        )
        assert.equal(
          dom.window.document.querySelector('[data-model-picker] [aria-label="Recent"]'),
          null,
          'a terminal agent is no chat, and is given no recent setups',
        )
        terminal.unmount()
      } finally {
        dom.window.localStorage.removeItem('builddog.recent-setups')
      }
    })

    // 4. The suggested tasks type themselves into the empty box, drawn over
    // the field and never in it; Tab takes the one showing.
    // The quiet wait and a few letters; and the wait and a whole title, which
    // is at most 48 letters and sits four seconds before it is erased.
    const SUGGESTION_SHOWN_MS = 4000 + 45 * 6
    const SUGGESTION_TYPED_MS = 4000 + 45 * 50
    const shownSuggestion = (view: Harness): string =>
      view.container.querySelector('[data-composer-suggestion]')?.firstChild?.textContent ?? ''
    const pressKey = async (field: HTMLElement, key: string): Promise<KeyboardEvent> => {
      const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      await act(async () => {
        field.dispatchEvent(event)
      })
      return event
    }
    // The panel is drawn on the real clock (its first render waits on it), then
    // the clock is faked and a key in the box starts the quiet wait again on it.
    const withSuggestionClock = async (
      view: Harness,
      fn: (advance: (ms: number) => Promise<void>) => Promise<void>,
    ): Promise<void> => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        await pressKey(composerField(view.container), 'Shift')
        await fn(async (ms) => {
          await act(async () => {
            vi.advanceTimersByTime(ms)
          })
        })
      } finally {
        vi.useRealTimers()
      }
    }

    await check('a suggestion types itself in after a quiet wait, and Tab takes its whole prompt', async () => {
      seedStore()
      const { SUGGESTION_BANK } = await import('./suggestionBank')
      const view = await render({ initialSelection: { kind: 'conversation' } })
      await withSuggestionClock(view, async (advance) => {
        const field = composerField(view.container)
        assert.ok(field.getAttribute('aria-description')?.includes('Tab'), 'the field says once that Tab takes one')
        assert.equal(composerPlaceholder(field), CHAT_COMPOSER_PLACEHOLDER, 'the placeholder shows before one starts')
        const early = await pressKey(field, 'Tab')
        assert.equal(early.defaultPrevented, false, 'before a suggestion shows, Tab keeps its meaning')
        assert.equal(composerText(field), '')

        await advance(SUGGESTION_TYPED_MS)
        const ghost = view.container.querySelector('[data-composer-suggestion]')
        assert.ok(ghost, 'a suggestion is drawn after the wait')
        assert.equal(ghost!.getAttribute('aria-hidden'), 'true', 'and a screen reader does not hear it typed')
        const typed = shownSuggestion(view)
        const entry = SUGGESTION_BANK.find((candidate) => candidate.title === typed)
        assert.ok(entry, `a bank title has typed itself in; got ${typed}`)
        assert.ok(ghost!.textContent?.includes('Tab to accept'), 'with the hint while it shows')
        assert.equal(composerText(field), '', 'the suggestion is never the field’s value')
        assert.equal(composerPlaceholder(field), '', 'and the placeholder steps aside for it')

        const accepted = await pressKey(field, 'Tab')
        assert.equal(accepted.defaultPrevented, true, 'Tab takes it')
        assert.equal(composerText(field), entry!.prompt, 'as the whole prompt that its card used to start')
        assert.equal(view.container.querySelector('[data-composer-suggestion]'), null, 'and the grey goes')
        assert.equal(view.launches.length, 0, 'taking one starts nothing')
        await pressKey(field, 'Enter')
        assert.equal(view.launches[0]?.prompt, entry!.prompt.trim(), 'Enter sends what Tab put in the box')
        view.unmount()
      })
    })

    await check('typing or pasting replaces a suggestion at once, and none is ever sent', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' } })
      await withSuggestionClock(view, async (advance) => {
        const field = composerField(view.container)
        await advance(SUGGESTION_SHOWN_MS)
        assert.notEqual(shownSuggestion(view), '', 'a suggestion is showing')
        await pressKey(field, 'm')
        assert.equal(shownSuggestion(view), '', 'a key hides it before its letter lands')
        await act(async () => {
          typeIntoComposer(field, 'my own task')
        })
        await advance(60_000)
        assert.equal(shownSuggestion(view), '', 'it does not come back while the box has words')
        assert.equal(composerText(field), 'my own task', 'and never mixes with them')
        const tab = await pressKey(field, 'Tab')
        assert.equal(tab.defaultPrevented, false, 'Tab with words in the box keeps its meaning')
        await pressKey(field, 'Enter')
        assert.equal(view.launches[0]?.prompt, 'my own task', 'only the person’s words are sent')

        await act(async () => {
          typeIntoComposer(field, '')
        })
        await advance(SUGGESTION_SHOWN_MS)
        assert.notEqual(shownSuggestion(view), '', 'cleared and left alone, the box suggests again')
        const paste = new dom.window.Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(paste, 'clipboardData', {
          value: { items: [], files: [], types: ['text/plain'], getData: () => 'pasted words' },
        })
        await act(async () => {
          field.dispatchEvent(paste)
        })
        assert.equal(shownSuggestion(view), '', 'a paste replaces it at once')
        view.unmount()
      })
    })

    // 5. Skills are offered by the picker whatever the CLI can type, and a
    //    chat says the one line every chat composer says, whatever the CLI.
    await check('the picker is there for every CLI and a chat says the shared placeholder', async () => {
      seedStore()
      const withPrefix = await render({ initialSelection: { kind: 'conversation' } })
      assert.equal(composerPlaceholder(composerField(withPrefix.container)), CHAT_COMPOSER_PLACEHOLDER)
      assert.ok(await skillsOffered(withPrefix), 'a claude runtime gets the picker')
      withPrefix.unmount()

      seedStore({
        plugins: [
          {
            id: 'opencode',
            displayName: 'OpenCode',
            source: 'bundled',
            version: 1,
            binary: 'opencode',
            resumeSession: false,
            sessionIdFromCaller: false,
            skillIntegration: {
              support: 'native',
              harnessId: 'opencode',
              installTargets: [],
              invocation: { explicitTemplate: 'Use the {{skillId}} skill.', explicitMention: true },
            },
          },
        ],
      })
      const noPrefix = await render({ initialSelection: { kind: 'conversation' } })
      assert.equal(composerPlaceholder(composerField(noPrefix.container)), CHAT_COMPOSER_PLACEHOLDER)
      assert.ok(await skillsOffered(noPrefix), 'and so does a CLI with no typed form')
      noPrefix.unmount()
    })

    // 5b. The picker itself: three groups, install and add on pick, chips,
    //     keyboard toggling, and the picks on the confirm in pick order.
    await check('the Skills & MCPs picker installs, adds and carries its picks onto the launch', async () => {
      seedStore()
      attachCalls.length = 0
      syncCalls.length = 0
      const view = await render()
      const settle = async () => {
        for (let i = 0; i < 3; i += 1) {
          await act(async () => {
            await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
          })
        }
      }
      await openSkills(view)
      await settle()
      // The surface is portalled to the body; the chips stay in the panel.
      const surface = () =>
        dom.window.document.querySelector('[role="dialog"][aria-label="Skills and MCPs"]') as HTMLElement | null
      assert.ok(surface(), 'the picker opened')
      const text = surface()!.textContent ?? ''
      // It opens on Skills; the servers are the other tab.
      for (const label of ['Skills in this workspace', 'Available to install', 'Install']) {
        assert.ok(text.includes(label), `the open picker shows "${label}"`)
      }
      assert.ok(!text.includes('builddog'), 'the servers wait behind their tab')
      const showServers = async () => {
        const tab = Array.from(surface()!.querySelectorAll('[role="radio"]')).find(
          (el) => el.textContent === 'MCP servers',
        ) as HTMLElement | undefined
        assert.ok(tab, 'the MCP servers tab is offered')
        await act(async () => {
          tab!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
      }
      const listbox = surface()!.querySelector('[role="listbox"]')
      assert.equal(listbox?.getAttribute('aria-multiselectable'), 'true', 'the list is a multi-select listbox')
      const input = surface()!.querySelector('input[aria-controls]') as HTMLInputElement | null
      assert.ok(input, 'the search field names the list it drives')
      assert.equal(input!.getAttribute('aria-controls'), listbox?.id, 'through aria-controls')
      assert.equal(input!.getAttribute('role'), null, 'and is not a combobox: rows toggle, they do not commit')

      // Pointer: an installed skill toggles straight to a chip.
      const changelogRow = surface()!.querySelector('[data-picker-row="skill:changelog"]') as HTMLElement | null
      assert.ok(changelogRow, 'the reachable skill is listed')
      await act(async () => {
        changelogRow!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(
        surface()!.querySelector('[data-picker-row="skill:changelog"]')?.getAttribute('aria-selected'),
        'true',
        'the row is checked',
      )
      assert.ok(
        view.find((el) => el.getAttribute('aria-label') === 'Remove skill changelog'),
        'and a chip appears',
      )
      assert.equal(attachCalls.length, 0, 'an installed skill installs nothing')

      // Keyboard: ↓ to the installable skill, ⏎ installs it and checks it.
      await act(async () => {
        input!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      })
      const designRow = surface()!.querySelector('[data-picker-row="skill:design-system"]') as HTMLElement | null
      assert.equal(
        input!.getAttribute('aria-activedescendant'),
        designRow?.id,
        'the highlight moved to the Install row',
      )
      await act(async () => {
        input!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      await settle()
      assert.deepEqual(
        attachCalls.map((call) => call.skillId),
        ['design-system'],
        'Enter installed it before anything else',
      )
      assert.ok(
        view.find((el) => el.getAttribute('aria-label') === 'Remove skill design-system'),
        'and it became a chip',
      )

      // An installed MCP server whose clients do not yet reach the launch CLI:
      // the pick adds the CLI and syncs the workspace config before it counts.
      // No "Add": the picker's Add rows were the bundled catalogue's servers,
      // and the catalogue is gone. What is left is the studio gateway and the
      // servers this workspace installed.
      await showServers()
      assert.ok((surface()!.textContent ?? '').includes('builddog'), 'the studio gateway is listed')
      const linearRow = surface()!.querySelector('[data-picker-row="mcp:linear"]') as HTMLElement | null
      assert.ok(linearRow, 'the installed server is listed')
      await act(async () => {
        linearRow!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await settle()
      assert.equal(syncCalls.length, 1, 'the workspace config was synced once')
      const synced = syncCalls[0] as {
        workspaceRoot: string
        settings: { servers: Record<string, { clients: string[]; enabled: boolean }> }
        clients?: string[]
      }
      assert.equal(synced.workspaceRoot, '/proj')
      assert.ok(synced.settings.servers.linear?.enabled, 'with the server enabled')
      assert.ok(synced.settings.servers.linear?.clients.includes('claude-code'), 'reaching the launch CLI')
      assert.ok(
        view.find((el) => el.getAttribute('aria-label') === 'Remove MCP server Linear'),
        'and it became a chip',
      )
      assert.deepEqual(synced.clients, ['claude-code'], 'the sync is scoped to the launch CLI')

      // The picks ride the confirm in pick order.
      const start = view.find((el) => el.tagName === 'BUTTON' && el.getAttribute('aria-label') === 'Start agent')
      await act(async () => {
        start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const launch = view.launches[0] as
        { skills?: Array<{ id: string }>; mcpServers?: Array<{ id: string }> } | undefined
      assert.deepEqual(
        launch?.skills?.map((skill) => skill.id),
        ['changelog', 'design-system'],
      )
      assert.deepEqual(
        launch?.mcpServers?.map((server) => server.id),
        ['linear'],
      )
      view.unmount()
    })

    // 5c. A sync that fails leaves nothing behind: the app's MCP settings are
    //     put back and the row says why.
    await check('a failed MCP sync rolls the settings back and stays on the row', async () => {
      // seedStore puts Linear back as it started: installed, but not yet
      // reaching the launch CLI, which is what makes the pick attempt a sync.
      seedStore()
      syncCalls.length = 0
      syncFailure = 'EACCES: .mcp.json is read-only'
      const view = await render()
      await openSkills(view)
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
        })
      }
      const surface = dom.window.document.querySelector('[role="dialog"][aria-label="Skills and MCPs"]') as HTMLElement
      const serversTab = Array.from(surface.querySelectorAll('[role="radio"]')).find(
        (el) => el.textContent === 'MCP servers',
      ) as HTMLElement
      await act(async () => {
        serversTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const linearRow = surface.querySelector('[data-picker-row="mcp:linear"]') as HTMLElement
      await act(async () => {
        linearRow.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
        })
      }
      assert.equal(syncCalls.length, 1)
      assert.ok((surface.textContent ?? '').includes('EACCES'), 'the row carries the error')
      assert.equal(
        view.find((el) => el.getAttribute('aria-label') === 'Remove MCP server Linear'),
        undefined,
        'no chip',
      )
      assert.deepEqual(
        useWorkspaceStore.getState().appSettings.mcp?.servers?.linear?.clients,
        ['codex'],
        'the settings were put back — the launch CLI the failed pick added is gone again',
      )
      syncFailure = null
      view.unmount()
    })

    // 5d. The door's connector list is the union of what is installed and what
    //     the catalogue offers — so a server that arrived by installing a PLUGIN
    //     is listed here on its own — which is now the only way a server gets
    //     here at all, since the bundled catalogue was retired.
    //     Checked against the row builder rather than through the render above,
    //     because the claim is about which rows exist, not about pressing one.
    await check('a server installed from a plugin is a row of its own', async () => {
      const { buildMcpRows } = await import('./SkillsAndMcpsPicker')
      const fromPlugin = {
        id: 'io-snyk-mcp',
        name: 'io-snyk-mcp',
        transport: 'stdio' as const,
        command: 'npx',
        args: ['-y', 'snyk@latest', 'mcp', '-t', 'stdio'],
        enabled: true,
        required: false,
        clients: ['claude-code'],
        scope: 'workspace' as const,
        source: 'source' as const,
        sourceRef: {
          sourceId: 'builddog',
          itemId: 'io-snyk-mcp',
          commitSha: '4f2a91c0000',
          // Where the declaring plugin's own files landed — what makes this a
          // server that arrived by installing a plugin.
          pluginRoot: '/proj/.claude/plugins/snyk',
        },
        riskLevel: 'local-command' as const,
      }
      const rows = buildMcpRows({ 'io-snyk-mcp': fromPlugin })
      const row = rows.find((entry) => entry.id === 'io-snyk-mcp')
      assert.ok(row, 'the plugin-installed server is a row')
      assert.equal(row!.state, 'installed', 'and it is installed — there is no Add row left to confuse it with')
      assert.equal(rows.filter((entry) => entry.id === 'io-snyk-mcp').length, 1, 'exactly once')

      // A disabled server is listed as disabled, whatever a CLI last said
      // about it: picking it switches it back on for the launch.
      const off = buildMcpRows({ 'io-snyk-mcp': { ...fromPlugin, enabled: false } }, [
        {
          id: 'io-snyk-mcp',
          transport: 'stdio',
          scope: 'workspace',
          configPath: '/proj/.mcp.json',
          status: 'connected',
        },
      ])
      assert.equal(off.find((entry) => entry.id === 'io-snyk-mcp')?.status, 'disabled', 'a disabled server says so')

      // A server only the CLI knows (its own settings, a plugin, its account)
      // is listed with what it reported, and is not the picker's to add.
      const reported = buildMcpRows({}, [
        { id: 'notion', transport: '', scope: 'session', status: 'needs-auth' },
        { id: 'figma', transport: '', scope: 'session', status: 'failed', error: 'ECONNREFUSED 127.0.0.1:3845' },
      ])
      assert.deepEqual(
        reported.filter((entry) => entry.state === 'configured').map((entry) => [entry.id, entry.status, entry.error]),
        [
          ['notion', 'needs-auth', undefined],
          ['figma', 'failed', 'ECONNREFUSED 127.0.0.1:3845'],
        ],
      )
    })

    // 6. The greeting (owner, 2026-12-09): the hound and one line above the box.
    await check('the greeting is the hound and one line', async () => {
      seedStore()
      const view = await render()
      assert.equal(view.container.querySelector('h1')?.textContent, 'What should we build?')
      assert.ok(view.container.querySelector('img[data-new-chat-hound]'), 'with the hound over it')
      assert.ok(view.container.querySelector('.new-chat-ground'), "and the theme's painting behind it")
      view.unmount()
    })

    // With Dog turned on, Dog waits in the hound's place and can be petted.
    await check('with Dog on, Dog waits where the hound was', async () => {
      seedStore()
      const settings = useWorkspaceStore.getState().appSettings
      useWorkspaceStore.setState({ appSettings: { ...settings, appearance: { ...settings.appearance, dog: true } } })
      const view = await render()
      assert.equal(view.container.querySelector('img[data-new-chat-hound]'), null, 'the hound steps aside')
      const dog = view.container.querySelector<HTMLButtonElement>('button[data-chat-dog]')
      assert.equal(dog?.dataset.chatDog, 'waiting-for-input', 'Dog faces the person and waits')
      await act(async () => dog?.click())
      assert.equal(dog?.dataset.chatDog, 'pet-reaction', 'and smiles when he is petted')
      view.unmount()
    })

    // 7. Nothing installed: the install route, not live-looking controls.
    await check('with no agent CLI the surface offers the install route', async () => {
      seedStore({ plugins: [] })
      const view = await render({ initialSelection: { kind: 'general' } })
      const text = view.text()
      assert.ok(text.includes('No agent is installed'), 'it says so plainly')
      assert.ok(
        view.container.querySelector('[data-new-chat-composer]')?.classList.contains('hidden'),
        'and hides the prompt that cannot run',
      )
      view.unmount()
    })

    // 8. The project choice is offered because the HOST can change it, never
    // because a project already happens to be set or other workspaces happen to
    // be open. Both of those were the old condition, and both hid the picker —
    // and the Browse row inside it — at exactly the moment it was needed.
    await check('a project can be chosen with nothing open and nothing selected', async () => {
      seedStore()
      // No folder at all: what the New chat door looks like on a fresh app.
      const empty = await render({
        folderPath: null,
        projectOptions: [],
        onSelectProject: () => {},
        onBrowseProject: () => {},
      })
      const trigger = empty.find((el) => /choose a folder/i.test(el.textContent ?? ''))
      assert.ok(trigger, 'with no project set the surface still offers to pick one')
      assert.equal(trigger?.tagName, 'BUTTON', 'and it is actionable, not a label')
      empty.unmount()

      // A folder, but no other workspace open — so no options to switch between.
      // Browse alone still has to be reachable.
      const soleProject = await render({
        folderPath: '/tmp/proj',
        projectOptions: [],
        onSelectProject: () => {},
        onBrowseProject: () => {},
      })
      const named = soleProject.find((el) => el.tagName === 'BUTTON' && /proj/.test(el.textContent ?? ''))
      assert.ok(named, 'the sole project is still a picker, because Browse is the point')
      soleProject.unmount()

      // The tab strip's "+": the project is a fact, not a choice, so no handlers
      // and no picker — the plain line is correct here and must not regress.
      const fixed = await render({ folderPath: '/tmp/proj' })
      assert.ok(fixed.text().includes('proj'), 'it still says where the agent will run')
      assert.equal(
        fixed.find((el) => el.tagName === 'BUTTON' && /choose a folder/i.test(el.textContent ?? '')),
        undefined,
        'but offers no choice it cannot honour',
      )
      fixed.unmount()
    })

    // ── Remote machines ──

    const machine = (id: string, machineName: string): Record<string, unknown> => ({
      id,
      machineName,
      endpoint: `${id}.tail:7777`,
      deviceId: `d-${id}`,
      deviceName: 'this-mac',
      scopes: ['workspace:read', 'workspace:operate'],
    })
    const workspace = (id: string, name: string, folderPath: string | null = `/home/${name}`) => ({
      id,
      name,
      mode: 'standard',
      folderPath,
    })
    const settle = async () => {
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    }
    const click = async (el: Element | null | undefined) => {
      assert.ok(el, 'the element to click exists')
      await act(async () => {
        el!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }
    const buttonWithText = (root: ParentNode, text: string) =>
      [...root.querySelectorAll('button')].find((button) => (button.textContent ?? '').trim().startsWith(text))
    // Permissions moved inside the model picker (owner, 2026-09-05), onto the one
    // trailing row beside the effort control, so reaching the rows is two clicks:
    // the engine chip on the panel, then the permission chip in the picker. The
    // picker is portaled, so both live on the document rather than in the panel's
    // own container.
    const engineChip = (view: Harness) =>
      [...view.container.querySelectorAll('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
      )
    const openPermissionsMenu = async (view: Harness, label: string): Promise<Element> => {
      await click(engineChip(view))
      const trigger = [...dom.window.document.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === `Permissions: ${label}`,
      )
      await click(trigger)
      const menu = dom.window.document.querySelector(`[role="menu"][aria-label="Permissions: ${label}"]`)
      assert.ok(menu, `the permission menu opens inside the model picker; wanted "Permissions: ${label}"`)
      return menu!
    }
    const machineTrigger = (view: Harness) =>
      view.container.querySelector<HTMLButtonElement>('[data-machine-trigger="true"]') ?? undefined
    const openMachineMenu = async (view: Harness) => {
      await click(machineTrigger(view))
      const menu = dom.window.document.querySelector('[role="menu"][aria-label="Machine this chat runs on"]')
      assert.ok(menu, 'the machine menu opens on the popover surface')
      return menu!
    }
    // Another machine slides to the folders on it, so the machine and where on
    // it are one pick: `where` is a project's name there or a folder's full
    // path, and with neither the machine's lone project is the one picked.
    const pickMachine = async (view: Harness, name: string, where?: string) => {
      const menu = await openMachineMenu(view)
      const row = buttonWithText(menu, name)
      await click(row)
      await settle()
      if (row?.getAttribute('aria-haspopup') !== 'menu') return
      await settle()
      await pickOnMachinePage(menu, where)
    }
    const pickOnMachinePage = async (menu: Element, where?: string) => {
      const page = menu.querySelector('[data-sliding-menu-page][data-active="true"]')
      assert.ok(page, 'another machine slides to its folders')
      if (where?.startsWith('/')) {
        const field = page!.querySelector<HTMLInputElement>('[data-machine-folder-field="true"]')
        assert.ok(field, 'the page takes a folder typed for the machine')
        await act(async () => {
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(field, where)
          field!.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        })
        await act(async () => {
          field!.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
      } else {
        const rows = [...page!.querySelectorAll<HTMLButtonElement>('[data-remote-project]')]
        const target = where
          ? rows.find((candidate) => (candidate.textContent ?? '').trim().startsWith(where))
          : rows.length === 1
            ? rows[0]
            : undefined
        assert.ok(target, `the machine's page lists ${where ?? 'its one project'}`)
        await click(target)
      }
      await settle()
    }
    const remoteRender = async (props: Record<string, unknown> = {}) =>
      render({
        folderPath: '/proj',
        projectOptions: [{ path: '/proj', label: 'proj' }],
        onSelectProject: () => {},
        onLaunchRemote: async () => {},
        ...props,
      })

    await check(
      'the machine dropdown lists This device first and default, paired machines alphabetically after',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m2', 'Studio'), machine('m1', 'Air'), machine('m3', 'mini')]
        const view = await remoteRender()
        await settle()
        const trigger = machineTrigger(view)
        assert.ok(trigger, 'the dropdown is offered once a machine is paired')
        assert.equal(
          trigger?.textContent?.trim(),
          'This device',
          'and opens on This device — never a remote on first open',
        )
        assert.equal(
          trigger?.querySelector('svg.icon-xs.shrink-0'),
          null,
          'no machine glyph on the trigger while local',
        )
        const menu = await openMachineMenu(view)
        const rows = [...menu.querySelectorAll('[role="menuitemradio"]')].map((row) =>
          (row.querySelector('span.min-w-0')?.textContent ?? '').trim(),
        )
        assert.equal(rows[0], 'This device', 'This device heads the list')
        assert.deepEqual(rows.slice(1), ['Air', 'mini', 'Studio'], 'then the machines, sorted')
        assert.ok(menu.querySelector('[data-machine-route="local"] svg'), 'This device wears a device glyph')
        assert.ok(!menu.textContent?.includes('Machine'), 'with no heading over the list')
        assert.equal(menu.querySelectorAll('[role="menu"]').length, 0, 'one menu role: the surface, no nested menu')
        view.unmount()
      },
    )

    await check(
      'picking a remote machine shows the glyph, requires an explicit project unless there is exactly one, and is remembered for the session',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air'), machine('m2', 'Mini')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: id === 'm1' ? [workspace('w1', 'alpha'), workspace('w2', 'beta')] : [workspace('w9', 'solo')],
          gaps: [],
        })
        const view = await remoteRender()
        await settle()
        // The machine and where on it, in one pick from the machine's page.
        await pickMachine(view, 'Air', 'beta')
        const trigger = machineTrigger(view)
        assert.ok(trigger?.textContent?.includes('Air'), 'the trigger names the machine')
        assert.ok(trigger?.querySelector('svg'), 'and wears the shared machine glyph only when remote')
        assert.ok(buttonWithText(view.container, 'beta'), 'the project picked on its page is the one shown')
        // The project chip lists the same folders, and changes only where on the machine.
        await click(buttonWithText(view.container, 'beta'))
        const projects = dom.window.document.querySelector('[role="menu"][aria-label="Folder on Air"]')
        assert.ok(projects, 'the remote project list opens')
        assert.equal(projects!.querySelectorAll('[role="menu"]').length, 0, 'no nested menu role')
        await click(buttonWithText(projects!, 'alpha'))
        assert.ok(buttonWithText(view.container, 'alpha'), 'an explicit pick is shown')
        assert.ok(machineTrigger(view)?.textContent?.includes('Air'), 'on the same machine')
        view.unmount()

        // Reopened on the session's machine, two projects there: nobody picks for you.
        const again = await remoteRender()
        await settle()
        assert.ok(machineTrigger(again)?.textContent?.includes('Air'), 'reopening keeps the session’s last machine')
        assert.ok(again.text().includes('Choose a folder'), 'two projects → nobody picks for you')
        useToastStore.setState({ toasts: [] })
        const field = composerField(again.container)
        await act(async () => typeIntoComposer(field, 'Fix it'))
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        assert.equal(useToastStore.getState().toasts[0]?.title, 'Choose a folder', 'and Enter says why nothing starts')
        useToastStore.setState({ toasts: [] })
        await pickMachine(again, 'Mini')
        assert.ok(buttonWithText(again.container, 'solo'), 'the Mini’s one project, picked on its page')
        await pickMachine(again, 'This device')
        again.unmount()
        const fresh = await remoteRender()
        await settle()
        assert.equal(
          machineTrigger(fresh)?.textContent?.trim(),
          'This device',
          'choosing This device forgets the remote',
        )
        fresh.unmount()
      },
    )

    await check(
      "a paired machine's New chat in folder opens on that machine and the project its chat stands in",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air'), machine('m2', 'Mini')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha'), workspace('w2', 'beta')],
          gaps: [],
        })
        const view = await remoteRender({ remoteProject: { route: 'tailnet:m2', workspaceId: 'w2' } })
        await settle()
        assert.ok(machineTrigger(view)?.textContent?.includes('Mini'), 'the machine is picked')
        assert.ok(buttonWithText(view.container, 'beta'), 'and the project, though there are two')
        view.unmount()
      },
    )

    // Every machine asked from here on is asked and never answers, nor does
    // this window's list of machines: what a panel shows then is only what the
    // machines answered before. Returns the undo.
    const silenceMachines = (): (() => void) => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const before = {
        list: api.environmentsList,
        browse: pairedStudio.answers['workspaces.list'],
        checkout: pairedStudio.answers['workspaces.checkout'],
      }
      const never = () => new Promise<never>(() => {})
      api.environmentsList = never
      pairedStudio.answers['workspaces.list'] = never
      pairedStudio.answers['workspaces.checkout'] = never
      newChatMemory.silent = true
      return () => {
        api.environmentsList = before.list
        pairedStudio.answers['workspaces.list'] = before.browse!
        pairedStudio.answers['workspaces.checkout'] = before.checkout!
        newChatMemory.silent = false
      }
    }
    // The panel's first commit, read before any effect of the panel has run.
    const firstFrameOf = async (props: Record<string, unknown>) => {
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      let frame: { machine: string; text: string } | null = null
      const FirstFrame = ({ children }: { children: React.ReactNode }) => {
        React.useLayoutEffect(() => {
          frame = {
            machine: container.querySelector('[data-machine-trigger="true"]')?.textContent?.trim() ?? '',
            text: container.textContent ?? '',
          }
        }, [])
        return children
      }
      const launches: Array<Record<string, unknown>> = []
      await act(async () => {
        root.render(
          React.createElement(
            FirstFrame,
            null,
            React.createElement(NewAgentPanel, {
              workspaceId: 'ws-1',
              initialSelection: { kind: 'general' },
              permissionPreset: 'none',
              onLaunch: () => {},
              folderPath: '/proj',
              projectOptions: [{ path: '/proj', label: 'proj' }],
              onSelectProject: () => {},
              onLaunchRemote: async (launch: Record<string, unknown>) => {
                launches.push(launch)
              },
              ...props,
            } as never),
          ),
        )
      })
      const view = {
        container,
        launches,
        unmount: () => {
          liveViews.delete(view)
          act(() => root.unmount())
          container.remove()
        },
      }
      liveViews.add(view)
      return { frame: frame as { machine: string; text: string } | null, view }
    }
    const sendFrom = async (container: HTMLElement, words: string) => {
      const textarea = composerField(container)
      await act(async () => {
        typeIntoComposer(textarea, words)
      })
      await act(async () => {
        textarea.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })
      await settle()
    }
    // A machine with two projects, of which beta is a copy of the project in
    // hand here, on its own branch and with its Worktree switch left off.
    const answerTwoProjects = () => {
      const builddog = {
        canonicalKey: 'github.com/acme/builddog',
        remoteUrl: 'git@github.com:acme/builddog.git',
        name: 'builddog',
      }
      localIdentityAnswer = (folderPath) => (folderPath === '/proj' ? builddog : null)
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        scopes: [],
        workspaces: [
          workspace('w1', 'alpha', '/srv/alpha'),
          { ...workspace('w2', 'beta', '/srv/beta'), repository: builddog },
        ],
        gaps: [],
      })
      machineCheckout = (_c, workspaceId) => ({
        ok: true,
        checkout: {
          workspaceId,
          git: true,
          branch: `kept-${workspaceId}`,
          defaultBranch: 'main',
          branches: [{ name: `kept-${workspaceId}`, current: true }],
          worktrees: [],
        },
      })
      newChatMemory.worktree.set('/srv/beta', false)
    }

    await check(
      "New chat reopened on the session's machine is whole in its first frame, from that machine's last answers",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        newChatMemory.worktree.clear()
        meshConnections = [machine('m1', 'Air')]
        answerTwoProjects()
        const first = await remoteRender()
        await settle()
        await pickMachine(first, 'Air', 'beta')
        await settle()
        first.unmount()

        // Reopened in a window that has not read its machines yet, with no
        // machine answering: everything shown is what they said last time.
        resetEnvironmentsForTests()
        const undo = silenceMachines()
        try {
          localIdentityAnswer = () => new Promise(() => {}) as never
          const { frame, view } = await firstFrameOf({})
          assert.ok(frame?.machine.includes('Air'), `the first frame is on the machine picked last: ${frame?.machine}`)
          assert.ok(!frame?.text.includes('Choose a folder'), 'and not waiting for its projects')
          await settle()
          assert.ok(machineTrigger(view as never)?.textContent?.includes('Air'), 'it stays there while Air is asked')
          await sendFrom(view.container, 'fix the build')
          assert.equal(view.launches.length, 1, 'a chat starts from what was kept')
          assert.equal(view.launches[0]?.route, 'tailnet:m1')
          assert.equal(view.launches[0]?.remoteWorkspaceId, 'w2', 'in the project picked there last')
          assert.equal(view.launches[0]?.branch, 'kept-w2', 'on the branch Air named for it')
          assert.equal('worktree' in (view.launches[0] ?? {}), false, 'with the Worktree switch where it was left')
          view.unmount()
        } finally {
          undo()
          localIdentityAnswer = () => null
        }
      },
    )

    await check(
      "New chat from a paired machine's chat, the first after the app starts, opens on that machine's last answers",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        newChatMemory.worktree.clear()
        meshConnections = [machine('m1', 'Air')]
        answerTwoProjects()
        const first = await remoteRender({ remoteProject: { route: 'tailnet:m1', workspaceId: 'w2' } })
        await settle()
        assert.ok(buttonWithText(first.container, 'beta'), 'the chat stands in beta')
        first.unmount()

        // The app starts again: this session picked no machine, the window
        // has listed none and holds nothing, and the disk has what was kept.
        resetEnvironmentsForTests()
        const { rememberedEnvironment } = await import('./newChatMachines')
        rememberedEnvironment.route = null
        const { reopenNewChatMachineCacheForTests } = await import('./newChatMachineCache')
        reopenNewChatMachineCacheForTests()
        const undo = silenceMachines()
        try {
          const { frame, view } = await firstFrameOf({ remoteProject: { route: 'tailnet:m1', workspaceId: 'w2' } })
          assert.ok(frame?.machine.includes('Air'), `the first frame is on the chat's machine: ${frame?.machine}`)
          assert.ok(frame?.text.includes('beta'), 'in the project its chat stands in')
          await sendFrom(view.container, 'fix the build')
          assert.equal(view.launches[0]?.remoteWorkspaceId, 'w2')
          assert.equal(view.launches[0]?.branch, 'kept-w2')
          assert.equal('worktree' in (view.launches[0] ?? {}), false)
          view.unmount()
        } finally {
          undo()
          localIdentityAnswer = () => null
        }
      },
    )

    await check(
      "a machine's fresh answer replaces the project drawn from its last one, and an asleep one says so",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const first = await remoteRender()
        await settle()
        await pickMachine(first, 'Air')
        await settle()
        first.unmount()

        // Air has a second project now, so it no longer picks one for you.
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha'), workspace('w2', 'beta', '/srv/beta')],
          gaps: [],
        })
        const { frame, view } = await firstFrameOf({})
        assert.ok(frame?.text.includes('alpha'), 'the first frame shows the lone project of last time')
        await settle()
        await settle()
        assert.ok(view.container.textContent?.includes('Choose a folder'), 'the fresh answer asks for a choice')
        view.unmount()

        // Gone offline: the machine is still the one aimed at, and says so.
        const { closeEnvironmentStudio } = await import('../../../studio/environmentStudio')
        closeEnvironmentStudio('tailnet:m1', (dom.window as unknown as { api: never }).api)
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: false,
          unreachableReason: 'Air is asleep.',
          unauthorized: false,
          scopes: [],
          workspaces: [],
          gaps: [],
        })
        const offline = await firstFrameOf({})
        assert.ok(offline.frame?.machine.includes('Air'))
        await settle()
        await settle()
        assert.ok(machineTrigger(offline.view as never)?.textContent?.includes('Air'), 'still on Air')
        assert.ok(offline.view.container.textContent?.includes('Unavailable'), 'which says it is unavailable')
        offline.view.unmount()
      },
    )

    // An SSH machine to aim at, as Settings › Machines lists one, for the checks below.
    const withSshMachine = async (run: () => Promise<void>) => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const before = {
        containers: api.containersEnabled,
        list: api.sshEnvironmentsList,
      }
      api.containersEnabled = true
      api.sshEnvironmentsList = async () => [
        { id: 'm1', label: 'dev@build-box', destination: 'dev@build-box', resolved: null, state: 'connected' },
      ]
      // No project of its own is open on the machine yet.
      machineBrowse = () => ({
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        workspaces: [],
        gaps: [],
      })
      try {
        await run()
      } finally {
        api.containersEnabled = before.containers
        api.sshEnvironmentsList = before.list
      }
    }
    const FAR_PROJECT = 'ssh://m1/home/dev/proj'
    const folderThere = (view: Harness) =>
      view.container.querySelector('[data-project-trigger][data-typed-folder]')?.getAttribute('data-typed-folder')

    await check(
      "an SSH machine's project picked in This device's list moves the chat to that machine, every time",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        await withSshMachine(async () => {
          for (const round of [1, 2]) {
            const remoteLaunches: Array<Record<string, unknown>> = []
            const view = await remoteRender({
              projectOptions: [
                { path: '/proj', label: 'proj' },
                { path: FAR_PROJECT, label: 'proj' },
              ],
              onLaunchRemote: async (launch: Record<string, unknown>) => {
                remoteLaunches.push(launch)
              },
            })
            await settle()
            assert.equal(machineTrigger(view)?.textContent?.trim(), 'This device', `round ${round}: opens here`)
            // The host scopes the door to the project picked in its list.
            await view.rerender({ folderPath: FAR_PROJECT })
            await settle()
            await settle()
            assert.equal(
              machineTrigger(view)?.textContent?.trim(),
              'dev@build-box',
              `round ${round}: a project carries its machine`,
            )
            assert.equal(folderThere(view), '/home/dev/proj', `round ${round}: in its folder there`)
            const textarea = composerField(view.container)
            await act(async () => {
              typeIntoComposer(textarea, 'fix the build')
            })
            await act(async () => {
              textarea.dispatchEvent(
                new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
              )
            })
            await settle()
            assert.equal(view.launches.length, 0, `round ${round}: nothing is started on this computer`)
            assert.equal(remoteLaunches.length, 1, `round ${round}: it is created on that machine`)
            assert.equal(remoteLaunches[0]?.route, 'ssh:m1')
            assert.equal(remoteLaunches[0]?.folder, '/home/dev/proj')
            view.unmount()
          }
        })
      },
    )

    await check(
      'New chat reopened on a folder that an SSH machine refused shows that folder, not the project the door was scoped to',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        await withSshMachine(async () => {
          const remoteLaunches: Array<Record<string, unknown>> = []
          const view = await remoteRender({
            folderPath: FAR_PROJECT,
            projectOptions: [{ path: FAR_PROJECT, label: 'proj' }],
            remoteProject: { route: 'ssh:m1', workspaceId: '', folder: '/home/dev/missing' },
            onLaunchRemote: async (launch: Record<string, unknown>) => {
              remoteLaunches.push(launch)
            },
          })
          await settle()
          await settle()
          assert.equal(folderThere(view), '/home/dev/missing', 'the refused folder comes back')
          const textarea = composerField(view.container)
          await act(async () => {
            typeIntoComposer(textarea, 'fix the build')
          })
          await act(async () => {
            textarea.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          await settle()
          assert.equal(remoteLaunches[0]?.folder, '/home/dev/missing', 'and is the folder that is sent again')
          view.unmount()
        })
      },
    )

    await check(
      "This device picked over an SSH machine's project leaves that project: no chat here in another machine's folder",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        await withSshMachine(async () => {
          let withoutProject = 0
          const selected: string[] = []
          const view = await remoteRender({
            // New chat from one of that machine's chats is scoped to its project.
            folderPath: FAR_PROJECT,
            projectOptions: [{ path: FAR_PROJECT, label: 'proj' }],
            onSelectProject: (path: string) => selected.push(path),
            onStartWithoutProject: () => {
              withoutProject += 1
            },
          })
          await settle()
          await settle()
          assert.equal(machineTrigger(view)?.textContent?.trim(), 'dev@build-box', 'it opens on that machine')
          await pickMachine(view, 'This device')
          assert.equal(machineTrigger(view)?.textContent?.trim(), 'This device')
          // As a machine without the project: a chat of no project here, not
          // that machine's folder named on this one.
          assert.equal(withoutProject, 1, 'the door leaves the other machine’s folder')
          assert.deepEqual(selected, [], 'and picks no other project for the person')
          view.unmount()
        })
      },
    )

    await check(
      "a paired machine's scheduled agent opens on that machine and its project, and saves, pauses and runs there",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air'), machine('m2', 'Mini')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha'), workspace('w2', 'beta')],
          gaps: [],
        })
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        const localUpdates: unknown[] = []
        api.updateScheduledAgent = async (...args: unknown[]) => {
          localUpdates.push(args)
          return { ok: false, message: 'not here' }
        }
        // That machine's Studio: what is saved and asked of its schedules there.
        const remoteUpdates: Array<Record<string, unknown>> = []
        pairedStudio.answers['schedules.update'] = (params) => {
          remoteUpdates.push(params)
          return { schedule: { ...agent, prompt: params.prompt } }
        }
        pairedStudio.answers['schedules.pause'] = () => ({ schedule: agent })
        pairedStudio.answers['schedules.runNow'] = () => ({ workspaceId: 'w-run' })
        const actions = () =>
          pairedStudio
            .writes()
            .filter((call) => call.method !== 'schedules.update')
            .map((call) => [call.connectionId, call.params.id, call.method])
        const agent = {
          id: 'sa-7',
          prompt: 'Look over the open pull requests.',
          schedule: { cron: '0 9 * * 1-5', timezone: 'UTC' },
          folderPath: '/home/beta',
          hostId: null,
          cli: 'claude-code',
          cliModel: null,
          permissionPreset: null,
          skills: [],
          mcpServers: [],
          // What it keeps there: chips that can be taken off, sent back by id.
          attachments: [
            { id: 'f-shot', name: 'shot.png', kind: 'picture' as const, mediaType: 'image/png', byteLength: 3 },
            { id: 'f-spec', name: 'spec.md', kind: 'file' as const, mediaType: 'text/markdown', byteLength: 6 },
          ],
          worktree: null,
          ownerModuleId: null,
          createdAt: 0,
          updatedAt: 0,
          lastRun: null,
          lastFailureSeenAt: null,
          nextRunAt: null,
        }
        const saved: unknown[] = []
        const view = await remoteRender({
          folderPath: null,
          editingScheduledAgent: agent,
          editingScheduledAgentRemote: {
            route: 'tailnet:m2',
            connectionId: 'm2',
            machineName: 'Mini',
            pausedAll: null,
          },
          onScheduled: (saved_: unknown) => saved.push(saved_),
        })
        await settle()
        await settle()
        assert.equal(machineTrigger(view), undefined, 'a schedule stays on its machine: no machine to pick')
        assert.equal(view.container.querySelector('[data-machine-line]')?.textContent, 'Mini', 'it names its machine')
        assert.ok(buttonWithText(view.container, 'beta'), 'and opens on its project there')
        const field = composerField(view.container)
        assert.equal(composerText(field), 'Look over the open pull requests.', 'and on its prompt')

        const removeSpec = view.find((el) => el.getAttribute('aria-label') === 'Remove spec.md')
        assert.ok(removeSpec, 'what it keeps shows as chips')
        assert.ok(view.find((el) => el.getAttribute('aria-label') === 'Remove shot.png'))
        await click(removeSpec)
        await act(async () => {
          typeIntoComposer(field, 'Look over the open pull requests, and label them.')
        })
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await settle()
        assert.equal(localUpdates.length, 0, 'never saved on this computer')
        assert.equal(remoteUpdates.length, 1)
        assert.deepEqual(
          { ...remoteUpdates[0], commandId: undefined, permissionPreset: undefined },
          {
            id: 'sa-7',
            prompt: 'Look over the open pull requests, and label them.',
            cron: '0 9 * * 1-5',
            timezone: 'UTC',
            cli: 'claude-code',
            model: '',
            worktree: false,
            skills: [],
            mcpServers: [],
            attachments: [{ id: 'f-shot' }],
            commandId: undefined,
            permissionPreset: undefined,
          },
          'saved there, whole, in the project it runs in, keeping the picture and not the file taken off',
        )
        assert.equal(pairedStudio.calls.find((call) => call.method === 'schedules.update')?.connectionId, 'm2')
        assert.equal(saved.length, 1, 'the host is told it saved')

        await click(view.container.querySelector('[data-schedule-editor-pause]'))
        await click(buttonWithText(view.container, 'Run now'))
        await settle()
        assert.deepEqual(
          actions(),
          [
            ['m2', 'sa-7', 'schedules.pause'],
            ['m2', 'sa-7', 'schedules.runNow'],
          ],
          'pause and Run now are asked of that machine',
        )

        // Another project there moves it, by one of that project's chats.
        await click(buttonWithText(view.container, 'beta'))
        const projects = dom.window.document.querySelector('[role="menu"][aria-label="Folder on Mini"]')
        await click(buttonWithText(projects!, 'alpha'))
        await act(async () => {
          composerField(view.container).dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await settle()
        assert.equal(remoteUpdates[1]?.workspaceId, 'w1')
        view.unmount()

        // Opening a schedule on its machine did not choose the next chat's.
        const fresh = await remoteRender()
        await settle()
        assert.equal(machineTrigger(fresh)?.textContent?.trim(), 'This device')
        fresh.unmount()
      },
    )

    await check(
      "a remote machine's project list holds its projects, never the worktrees its chats run in",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [
            workspace('w1', 'alpha', '/Users/dev/alpha'),
            workspace('w2', 'slot', '/Users/dev/.builddog-worktrees/alpha/pool-01'),
            workspace('w3', 'cut', '/Users/dev/.builddog-worktrees/alpha/chat-k_iq'),
            // Open over there only through a worktree chat: still its project.
            workspace('w4', 'cut', '/Users/dev/.builddog-worktrees/beta/chat-3kmu'),
          ],
          gaps: [],
        })
        const view = await remoteRender()
        await settle()
        // The machine's page: the folders on it, the list the project chip opens too.
        const menu = await openMachineMenu(view)
        await click(buttonWithText(menu, 'Air'))
        await settle()
        const page = menu.querySelector('[data-sliding-menu-page="machine:tailnet:m1"]')
        assert.equal(page?.getAttribute('data-active'), 'true', 'Air slides to its folders')
        assert.equal(page?.getAttribute('aria-label'), 'Air', 'its page is named by the machine')
        // A folder there none of its chats stands in yet, typed by its path.
        assert.ok(page!.querySelector('input[aria-label="A folder on Air"]'), 'a field takes a folder there')
        const rows = [...page!.querySelectorAll('[role="menuitemradio"]')].map((row) =>
          [...row.querySelectorAll('span.block')].map((span) => span.textContent?.trim()),
        )
        assert.deepEqual(rows, [
          ['alpha', '/Users/dev/alpha'],
          ['beta', '/Users/dev/beta'],
          // A chat under no project, which every machine on the protocol takes.
          [],
        ])
        assert.match(page!.textContent ?? '', /No folder/)
        view.unmount()
      },
    )

    await check(
      "on Windows this computer's machines lead the dropdown, a pick rides the launch, and a WSL folder picks its distribution",
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            {
              id: 'wsl:Ubuntu',
              kind: 'wsl',
              label: 'WSL: Ubuntu',
              pathStyle: 'wsl',
              state: 'ready',
              isDefaultDistro: true,
              enabled: true,
            },
            { id: 'wsl:Debian', kind: 'wsl', label: 'WSL: Debian', pathStyle: 'wsl', state: 'stopped', enabled: true },
          ],
          wsl: { available: true },
        }
        try {
          const view = await render({
            folderPath: 'C:\\Users\\dev\\repo',
            projectOptions: [{ path: 'C:\\Users\\dev\\repo', label: 'repo' }],
            onSelectProject: () => {},
          })
          await settle()
          assert.equal(
            machineTrigger(view)?.textContent?.trim(),
            'This PC (Windows)',
            'a Windows folder starts on This PC, with no remote paired at all',
          )
          const menu = await openMachineMenu(view)
          const rows = [...menu.querySelectorAll('[role="menuitemradio"]')].map((row) =>
            (row.querySelector('span.min-w-0')?.textContent ?? '').trim(),
          )
          assert.deepEqual(rows.slice(0, 3), ['This PC (Windows)', 'WSL: Ubuntu', 'WSL: Debian'])
          await click(buttonWithText(menu, 'WSL: Debian'))
          await settle()
          assert.equal(machineTrigger(view)?.textContent?.trim(), 'WSL: Debian')
          assert.ok(detectCalls.some((call) => JSON.stringify(call).includes('"hostId":"wsl:Debian"')))
          const start = [...view.container.querySelectorAll('button')].find(
            (button) => button.getAttribute('aria-label') === 'Start agent',
          )
          await act(async () => {
            start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
          })
          assert.equal(view.launches.at(-1)?.hostId, 'wsl:Debian', 'the machine rides the launch') // chat-locality-allow: the launch's machine
          view.unmount()

          // Debian is then turned off: the remembered pick no longer counts.
          const offered = hostsAnswer.hosts
          hostsAnswer = { ...hostsAnswer, hosts: offered.filter((host) => host.id !== 'wsl:Debian') }
          const afterOff = await render({
            folderPath: 'C:\\Users\\dev\\repo',
            projectOptions: [],
            onSelectProject: () => {},
          })
          await settle()
          assert.equal(
            machineTrigger(afterOff)?.textContent?.trim(),
            'This PC (Windows)',
            'a machine no longer offered',
          )
          afterOff.unmount()
          hostsAnswer = { ...hostsAnswer, hosts: offered }

          const inDistro = await render({
            folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
            projectOptions: [],
            onSelectProject: () => {},
          })
          await settle()
          assert.equal(machineTrigger(inDistro)?.textContent?.trim(), 'WSL: Ubuntu', 'the folder names its machine')
          const distroMenu = await openMachineMenu(inDistro)
          const debian = [...distroMenu.querySelectorAll<HTMLButtonElement>('[data-machine-route="wsl:Debian"]')][0]
          assert.equal(debian?.disabled, true, 'another distribution cannot take a folder inside this one')
          assert.match(debian?.textContent ?? '', /can’t open a folder inside Ubuntu/u)
          // This PC can take it (owner ruling 2026-10-03): the pick wins over
          // the folder and rides the launch, and the tray above the box warns
          // what it costs and offers the machine that is fast.
          const thisPc = [...distroMenu.querySelectorAll<HTMLButtonElement>('[data-machine-option="true"]')][0]
          assert.equal(thisPc?.textContent?.trim(), 'This PC (Windows)')
          assert.equal(thisPc?.disabled, false, 'This PC is never refused a folder inside a distribution')
          await click(thisPc!)
          await settle()
          assert.equal(machineTrigger(inDistro)?.textContent?.trim(), 'This PC (Windows)', 'the pick wins')
          const warning = inDistro.container.querySelector('[data-tray-tone="warn"]')
          assert.equal(
            warning?.textContent?.includes(
              'This folder is on the WSL file system. Run it in WSL for faster file operations.',
            ),
            true,
            'the warning sits in the tray, not on a line under the box',
          )
          const startHere = [...inDistro.container.querySelectorAll('button')].find(
            (button) => button.getAttribute('aria-label') === 'Start agent',
          )
          await act(async () => {
            startHere!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
          })
          assert.equal(inDistro.launches.at(-1)?.hostId, 'local', 'This PC rides the launch') // chat-locality-allow: the launch's machine
          const runInWsl = [...inDistro.container.querySelectorAll('button')].find(
            (button) => button.textContent?.trim() === 'Run in WSL: Ubuntu',
          )
          await click(runInWsl!)
          await settle()
          assert.equal(machineTrigger(inDistro)?.textContent?.trim(), 'WSL: Ubuntu', 'the warning switches machine')
          assert.equal(inDistro.container.querySelector('[data-tray-tone="warn"]'), null, 'and then has nothing to say')
          inDistro.unmount()
        } finally {
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
        }
      },
    )

    await check('New chat over a WSL chat on a Windows folder opens on that distribution, not on This PC', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      hostsAnswer = {
        hosts: [
          { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
          { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
        ],
        wsl: { available: true },
      }
      try {
        const door = {
          initialSelection: { kind: 'conversation' },
          folderPath: 'C:\\code\\app',
          projectOptions: [],
          onSelectProject: () => {},
          onLaunchRemote: async () => {},
        }
        const view = await render({ ...door, initialHostId: 'wsl:Ubuntu' })
        await settle()
        assert.equal(machineTrigger(view)?.textContent?.trim(), 'WSL: Ubuntu')
        view.unmount()
        const plain = await render(door)
        await settle()
        assert.notEqual(machineTrigger(plain)?.textContent?.trim(), 'WSL: Ubuntu', 'the folder alone names no machine')
        plain.unmount()
        // The app was started again: nothing is picked in this session, and the
        // settings say that the folder was last opened on Ubuntu.
        useWorkspaceStore.setState((state) => ({
          appSettings: { ...state.appSettings, projectHosts: { 'c:/code/app': 'wsl:Ubuntu' as const } },
        }))
        const again = await render({ ...door, folderPath: 'C:\\code\\other' })
        await settle()
        assert.notEqual(machineTrigger(again)?.textContent?.trim(), 'WSL: Ubuntu', 'another folder stays on This PC')
        again.unmount()
        const kept = await render(door)
        await settle()
        assert.equal(machineTrigger(kept)?.textContent?.trim(), 'WSL: Ubuntu')
        kept.unmount()
      } finally {
        hostsAnswer = { hosts: [], wsl: null }
        resetRememberedMachineForTests()
      }
    })

    await check(
      'a Claude Code chat on a WSL machine is started by that distribution, never as a chat here',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
          ],
          wsl: { available: true },
        }
        try {
          const remoteLaunches: Array<Record<string, unknown>> = []
          const view = await render({
            initialSelection: { kind: 'conversation' },
            folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
            projectOptions: [],
            onSelectProject: () => {},
            launchesInBackground: true,
            onLaunchRemote: async (launch: Record<string, unknown>) => {
              remoteLaunches.push(launch)
            },
          })
          await settle()
          assert.equal(machineTrigger(view)?.textContent?.trim(), 'WSL: Ubuntu')
          const menu = await openMachineMenu(view)
          const ubuntu = menu.querySelector<HTMLButtonElement>('[data-machine-route="wsl:Ubuntu"]')
          assert.equal(ubuntu?.disabled, false, 'a chat may pick the distribution')
          assert.doesNotMatch(ubuntu?.textContent ?? '', /run on This PC/u)
          await act(async () => {
            dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          })
          const field = composerField(view.container)
          await act(async () => {
            typeIntoComposer(field, 'hi')
          })
          // A chat there opens as it starts, so the send offers no "keeps New chat open".
          await act(async () => view.container.querySelector<HTMLElement>('[data-composer-send]')!.focus())
          assert.equal(
            dom.window.document.querySelector('[role="tooltip"]')?.textContent,
            'Starts Claude Code as a chat',
          )
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          assert.equal(view.launches.length, 0, 'no chat of this computer is made for it')
          assert.equal(remoteLaunches.length, 1, 'the distribution starts it')
          assert.equal(remoteLaunches[0]?.route, 'wsl:Ubuntu', 'where its folder is, not on This PC')
          assert.equal(remoteLaunches[0]?.folder, '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo')
          assert.equal(remoteLaunches[0]?.prompt, 'hi')
          view.unmount()
        } finally {
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
        }
      },
    )

    // Every chat runtime runs on a WSL machine (owner ruling 2026-10-01): a
    // Codex chat there is neither stranded nor sent back to This PC.
    await check('a Codex chat on a WSL machine is started by that distribution, like any other chat', async () => {
      seedStore({
        plugins: [
          {
            id: 'codex',
            displayName: 'Codex',
            source: 'bundled',
            version: 1,
            binary: 'codex',
            resumeSession: true,
            sessionIdFromCaller: true,
          },
        ],
      })
      resetRememberedMachineForTests()
      meshConnections = []
      detectAnswer = {
        codex: { cli: 'codex', installed: true, resolvedPath: '/home/dev/.local/bin/codex', version: '1' },
      }
      hostsAnswer = {
        hosts: [
          { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
          { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
        ],
        wsl: { available: true },
      }
      try {
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await render({
          initialSelection: { kind: 'conversation' },
          folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
          projectOptions: [],
          onSelectProject: () => {},
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        assert.equal(machineTrigger(view)?.textContent?.trim(), 'WSL: Ubuntu')
        assert.doesNotMatch(view.text(), /This PC only|Pick Claude Code/u, 'nothing says the chat cannot run there')
        const menu = await openMachineMenu(view)
        const ubuntu = menu.querySelector<HTMLButtonElement>('[data-machine-route="wsl:Ubuntu"]')
        assert.equal(ubuntu?.disabled, false, 'a Codex chat may pick the distribution')
        assert.doesNotMatch(ubuntu?.textContent ?? '', /run on This PC/u)
        await act(async () => {
          dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        })
        const field = composerField(view.container)
        await act(async () => {
          typeIntoComposer(field, 'hi')
        })
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        assert.equal(view.launches.length, 0, 'no chat of this computer is made for it')
        assert.equal(remoteLaunches[0]?.cli, 'codex')
        assert.equal(remoteLaunches[0]?.route, 'wsl:Ubuntu', 'the Codex chat is started where its folder is')
        view.unmount()
      } finally {
        detectAnswer = claudeOnly
        hostsAnswer = { hosts: [], wsl: null }
        resetRememberedMachineForTests()
      }
    })

    await check('a chat in a WSL distribution takes the files attached from this computer', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      writeNewChatDraft('wsl-chat-files', { prompt: 'summarise', files: ['C:\\Users\\dev\\Desktop\\budget.xlsx'] })
      hostsAnswer = {
        hosts: [
          { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
          { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
        ],
        wsl: { available: true },
      }
      try {
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await render({
          initialSelection: { kind: 'conversation' },
          draftKey: 'wsl-chat-files',
          folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
          projectOptions: [],
          onSelectProject: () => {},
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        useToastStore.setState({ toasts: [] })
        const field = composerField(view.container)
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        assert.equal(useToastStore.getState().toasts.length, 0, 'nothing is refused')
        assert.equal(remoteLaunches[0]?.route, 'wsl:Ubuntu')
        assert.deepEqual(remoteLaunches[0]?.files, ['C:\\Users\\dev\\Desktop\\budget.xlsx'], 'sent up by its path here')
        assert.equal(remoteLaunches[0]?.prompt, 'summarise', 'and not typed into the words')
        view.unmount()
      } finally {
        hostsAnswer = { hosts: [], wsl: null }
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
      }
    })

    // The agent picker for a chat on another machine lists that machine's
    // agent CLIs, asked of its own Studio, never this computer's.
    await check(
      'a chat on another machine starts with an agent CLI that machine has, not one this computer has',
      async () => {
        const codex = {
          id: 'codex',
          displayName: 'Codex',
          source: 'bundled',
          version: 1,
          binary: 'codex',
          resumeSession: true,
          sessionIdFromCaller: true,
        }
        const claude = { ...codex, id: 'claude-code', displayName: 'Claude Code', binary: 'claude' }
        seedStore({ plugins: [claude, codex] })
        useWorkspaceStore.setState({
          cliAvailability: {
            'claude-code': { cli: 'claude-code', installed: true, resolvedPath: '/usr/bin/claude', version: '1' },
            codex: { cli: 'codex', installed: false, resolvedPath: null, version: null },
          } as never,
          cliAvailabilityStatus: 'ready' as never,
        })
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const asked: string[] = []
        pairedStudio.capabilities.add(STUDIO_AGENT_SETTINGS_CAPABILITY)
        pairedStudio.answers['cliRuntimes.detect'] = (params, connectionId) => {
          asked.push(`${connectionId} ${String(params.cli)}`)
          const installed = params.cli === 'codex'
          return {
            cli: params.cli,
            binary: String(params.cli),
            installed,
            version: null,
            resolvedPath: null,
            hostId: 'local',
            error: null,
          }
        }
        try {
          const remoteLaunches: Array<Record<string, unknown>> = []
          const view = await remoteRender({
            initialSelection: { kind: 'conversation' },
            onLaunchRemote: async (launch: Record<string, unknown>) => {
              remoteLaunches.push(launch)
            },
          })
          await settle()
          await pickMachine(view, 'Air')
          await settle()
          assert.ok(asked.includes('m1 codex'), `that machine is asked which CLIs it has: ${asked.join(', ')}`)
          const field = composerField(view.container)
          await act(async () => {
            typeIntoComposer(field, 'hi')
          })
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          await settle()
          assert.equal(remoteLaunches.length, 1)
          assert.equal(remoteLaunches[0]?.cli, 'codex', 'the CLI that machine has')
          view.unmount()
        } finally {
          pairedStudio.capabilities.delete(STUDIO_AGENT_SETTINGS_CAPABILITY)
          delete pairedStudio.answers['cliRuntimes.detect']
          useWorkspaceStore.setState({ cliAvailability: {} as never })
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      'beside another machine’s chat, the panel offers that machine’s agents and joins the chat there, and a shell goes to the host',
      async () => {
        const codex = {
          id: 'codex',
          displayName: 'Codex',
          source: 'bundled',
          version: 1,
          binary: 'codex',
          resumeSession: true,
          sessionIdFromCaller: true,
        }
        seedStore({
          plugins: [{ ...codex, id: 'claude-code', displayName: 'Claude Code', binary: 'claude' }, codex],
        })
        // This computer has Claude Code alone; the chat's machine has Codex alone.
        useWorkspaceStore.setState({
          cliAvailability: {
            'claude-code': {
              cli: 'claude-code',
              binary: 'claude',
              installed: true,
              version: null,
              resolvedPath: null,
              hostId: 'local',
              error: null,
            },
          } as never,
          cliAvailabilityStatus: 'ready' as never,
        })
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air'), machine('m2', 'Studio')]
        const checkouts: string[] = []
        const before = machineCheckout
        machineCheckout = (id, workspaceId) => {
          checkouts.push(`${id} ${workspaceId}`)
          return before(id, workspaceId)
        }
        pairedStudio.capabilities.add(STUDIO_AGENT_SETTINGS_CAPABILITY)
        pairedStudio.answers['cliRuntimes.detect'] = (params) => ({
          cli: params.cli,
          binary: String(params.cli),
          installed: params.cli === 'codex',
          version: null,
          resolvedPath: null,
          hostId: 'local',
          error: null,
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const { remoteProjectOfChat } = await import('./remoteProjects')
        const props = {
          workspaceId: 'waiting:tailnet:m1|chat-1',
          initialSelection: { kind: 'conversation' },
          inChat: {
            target: { route: 'tailnet:m1', name: 'Air' },
            project: remoteProjectOfChat('chat-1', workspace('chat-1', 'Fix it', '/srv/alpha') as never),
          },
          onLaunchRemote: async (launch: Record<string, unknown>) => void remoteLaunches.push(launch),
        }
        try {
          const view = await render(props)
          await settle()
          assert.ok(view.text().includes('Air'), 'it says the machine')
          assert.ok(view.text().includes('alpha'), 'and the project')
          assert.equal(machineTrigger(view) ?? null, null, 'neither is a choice')
          assert.ok(checkouts.includes('m1 chat-1'), 'the branch is the chat’s own')
          assert.ok(!view.text().includes('Worktree'), 'it runs in the chat’s folder')
          const menu = await openOptions(view)
          assert.ok(menu?.querySelector('[data-start-as="terminal"]'), 'a shell is offered')
          assert.equal(menu?.querySelector('[data-start-as="general"]'), null, 'a CLI in a terminal is not')
          await act(async () => {
            dom.window.document.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
            )
          })
          const field = composerField(view.container)
          await act(async () => {
            typeIntoComposer(field, 'Review it')
          })
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          await settle()
          assert.equal(view.launches.length, 0, 'nothing starts on this computer')
          assert.equal(remoteLaunches.length, 1)
          assert.equal(remoteLaunches[0]?.route, 'tailnet:m1')
          assert.equal(remoteLaunches[0]?.remoteWorkspaceId, 'chat-1')
          assert.equal(remoteLaunches[0]?.folder, undefined)
          assert.equal(remoteLaunches[0]?.worktree, undefined)
          assert.equal(remoteLaunches[0]?.cli, 'codex', 'the CLI that machine has')
          view.unmount()

          const shell = await render(props)
          await settle()
          await pickKind(shell, 'terminal')
          await settle()
          await click(shell.container.querySelector<HTMLElement>('button[aria-label="Open terminal"]')!)
          assert.equal(remoteLaunches.length, 1)
          assert.equal(shell.launches.at(-1)?.kind, 'terminal', 'the host opens it, on the chat’s machine')
          shell.unmount()
        } finally {
          machineCheckout = before
          pairedStudio.capabilities.delete(STUDIO_AGENT_SETTINGS_CAPABILITY)
          delete pairedStudio.answers['cliRuntimes.detect']
          useWorkspaceStore.setState({ cliAvailability: {} as never })
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      'a project’s empty chat greets as the project, keeps its own draft, and starts a chat in the project’s folder on any machine',
      async () => {
        seedStore({})
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        const { listNewChatDrafts, resetNewChatDraftsForTests } = await import('./newChatDraft')
        const { REMOTE_TYPED_FOLDER } = await import('./remoteProjects')
        resetNewChatDraftsForTests()
        for (const route of ['local', 'tailnet:m1']) {
          const remoteLaunches: Array<Record<string, unknown>> = []
          const kept: string[] = []
          const view = await render({
            workspaceId: '',
            initialSelection: { kind: 'conversation' },
            inChat: {
              target: { route, name: 'Air' },
              project: { ...REMOTE_TYPED_FOLDER, name: 'alpha', folderPath: '/srv/alpha' },
            },
            inProject: {
              greeting: React.createElement('h1', {}, 'Storefront'),
              placeholder: 'Message Storefront',
              readDraft: () => ({
                folderPath: null,
                prompt: 'Add a dark',
                images: [],
                files: [],
                selection: null,
                engine: null,
                skills: [],
                mcpServers: [],
              }),
              keepDraft: (draft: { prompt: string }) => void kept.push(draft.prompt),
            },
            onLaunchRemote: async (launch: Record<string, unknown>) => void remoteLaunches.push(launch),
          })
          await settle()
          assert.ok(view.text().includes('Storefront') && view.text().includes('alpha'))
          assert.ok(!view.text().includes('Worktree'), 'it runs in the project’s folder')
          const menu = await openOptions(view)
          assert.equal(menu?.querySelector('[data-start-as="terminal"]') ?? null, null, 'it starts a chat alone')
          const field = composerField(view.container)
          await act(async () => {
            typeIntoComposer(field, 'Add a dark mode')
          })
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          await settle()
          assert.deepEqual([kept[0], kept.at(-1)], ['Add a dark', 'Add a dark mode'])
          assert.equal(view.launches.length, 0)
          assert.equal(remoteLaunches.length, 1)
          assert.equal(remoteLaunches[0]?.route, route)
          assert.equal(remoteLaunches[0]?.folder, '/srv/alpha')
          assert.equal(remoteLaunches[0]?.worktree, undefined)
          view.unmount()
        }
        assert.deepEqual(listNewChatDrafts(), [], 'its draft is not one of the Drafts')
        resetRememberedMachineForTests()
      },
    )

    await check(
      'a New agent tab whose machine refuses while its chat is behind opens again on the message, and a closed one leaves it in Drafts',
      async () => {
        const entry = (id: string, displayName: string) => ({
          id,
          displayName,
          source: 'bundled',
          version: 1,
          binary: id,
          resumeSession: true,
          sessionIdFromCaller: true,
          reasoningSelection: { levels: [{ id: 'low' }, { id: 'high' }] },
        })
        seedStore({
          plugins: [entry('claude-code', 'Claude Code'), entry('codex', 'Codex')],
          models: { codex: [{ id: 'gpt-5' }] },
        })
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        const WorkspaceLayout = (await import('../WorkspaceLayout')).default
        const { farViewOf } = await import('../../../utils/windowViews.test-helper')
        const { getModel, removeNewAgentTab } = await import('../../../utils/modelRegistry')
        const { startEnvironmentNewAgent } = await import('../manager/environmentNewAgent')
        const { remoteProjectOfChat } = await import('./remoteProjects')
        const { listNewChatDrafts, resetNewChatDraftsForTests } = await import('./newChatDraft')
        const held = await import('./newAgentTabLaunch')
        resetNewChatDraftsForTests()
        const far = {
          ...farViewOf('tailnet:m1', 'chat-1'),
          layoutModel: {
            global: {},
            borders: [],
            layout: {
              type: 'row',
              children: [
                {
                  type: 'tabset',
                  id: 'strip',
                  selected: 0,
                  children: [{ type: 'tab', id: 'new-1', name: 'Cara Doyle', component: 'new-agent', config: {} }],
                },
              ],
            },
          } as never,
        }
        useWorkspaceStore.setState({ workspaces: [], chatViews: [far], activeChat: far.key } as never)
        const layer = far.key
        const inChat = {
          target: { route: 'tailnet:m1', name: 'Air' },
          project: remoteProjectOfChat('chat-1', workspace('chat-1', 'Fix it', '/srv/alpha') as never),
        }
        // What the tab carries besides its words, as if picked there.
        held.holdTabLaunch(layer, 'new-1', {
          folderPath: null,
          prompt: '',
          images: [{ id: 'img-1', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 4, path: '/tmp/shot.png' }],
          files: ['/Users/dev/notes.md'],
          selection: { kind: 'conversation' },
          engine: { cli: 'codex', model: 'gpt-5', reasoning: 'high' },
          skills: [{ id: 'changelog', name: 'changelog', source: 'custom', harnesses: [], installState: 'installed' }],
          mcpServers: [],
        })

        const sent: Array<Record<string, unknown>> = []
        const toasts: Array<{ description?: unknown }> = []
        let fail: (error: Error) => void = () => {}
        const renderNewAgentPanel = (tabId: string) =>
          React.createElement(NewAgentPanel, {
            workspaceId: layer,
            tabId,
            conversationWorkspaceSupported: true,
            initialSelection: { kind: 'conversation' },
            permissionPreset: 'none',
            onLaunch: () => {},
            onClose: () => {},
            inChat,
            onLaunchRemote: (launch: never) => {
              sent.push(launch)
              return startEnvironmentNewAgent(launch, {
                create: () => new Promise((_resolve, reject) => (fail = reject)),
                placeTab: () => assert.fail('no agent was made'),
                refused: () => held.tabLaunchRefused(tabId),
                giveBack: () => assert.fail('no agent was made'),
                toast: (toast) => void toasts.push(toast),
              })
            },
          } as never)
        const container = dom.window.document.createElement('div')
        dom.window.document.body.appendChild(container)
        const root = createRoot(container)
        const show = async (front: boolean) => {
          await act(async () =>
            root.render(
              React.createElement(WorkspaceLayout, {
                workspaceId: layer,
                renderNewAgentPanel: front ? renderNewAgentPanel : undefined,
              }),
            ),
          )
          for (let i = 0; i < 4; i += 1) await settle()
        }
        // The layout draws a tab's body only once it has a size, which jsdom gives nothing.
        const measured = vi
          .spyOn(dom.window.HTMLElement.prototype, 'getBoundingClientRect')
          .mockReturnValue({ x: 0, y: 0, top: 0, left: 0, width: 800, height: 600, right: 800, bottom: 600 } as DOMRect)
        const boxes = () => container.querySelectorAll('[contenteditable="true"], textarea')
        const enter = () =>
          act(async () => {
            composerField(container).dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
        const refuse = async () => {
          await act(async () => fail(new Error('Codex is not installed.')))
          await settle()
        }
        try {
          await show(true)
          assert.equal(held.tabLaunchRefused('new-1'), 'tab')
          await settle()
          await act(async () => typeIntoComposer(composerField(container), 'Review the parser'))
          await enter()
          assert.equal(sent.length, 1)
          assert.equal(sent[0]?.prompt, 'Review the parser')

          await show(false)
          assert.equal(boxes().length, 0, 'the panel is gone while its chat is behind')

          // Back before that machine answers: the words are there, and Enter sends no second agent.
          await show(true)
          assert.equal(composerText(composerField(container)), 'Review the parser')
          await enter()
          assert.equal(sent.length, 1, 'it is still waiting on the first')

          await show(false)
          await refuse()
          assert.equal(toasts.at(-1)?.description, 'Codex is not installed.')
          await show(true)
          assert.equal(composerText(composerField(container)), 'Review the parser', 'once, not twice')
          await enter()
          assert.equal(sent.length, 2, 'and it can be sent again')
          assert.deepEqual(sent[1], sent[0], 'with the same agent, model, effort, picture, file and skill')
          assert.deepEqual(
            [sent[0]?.cli, sent[0]?.cliModel, sent[0]?.effort, sent[0]?.files, sent[0]?.skills],
            ['codex', 'gpt-5', 'high', ['/Users/dev/notes.md'], ['changelog']],
          )
          assert.equal((sent[0]?.images as unknown[]).length, 1)

          // Refused with the panel up: its own words stay, once.
          await refuse()
          assert.equal(composerText(composerField(container)), 'Review the parser')

          await enter()
          await act(async () => void removeNewAgentTab(layer, 'new-1'))
          await refuse()
          assert.equal(toasts.at(-1)?.description, 'Codex is not installed. Your message is in Drafts.')
          assert.deepEqual(
            listNewChatDrafts().map(({ draft }) => [draft.prompt, draft.images.length, draft.files]),
            [['Review the parser', 1, ['/Users/dev/notes.md']]],
          )
          assert.equal(held.heldTabDraft('new-1'), null)

          // A tab that closes after its refusal takes what was held with it.
          const { addNewAgentTab } = await import('../../../utils/modelRegistry')
          let next = ''
          await act(async () => void (next = addNewAgentTab(layer, 'Cara Doyle')!))
          held.holdTabLaunch(layer, next, listNewChatDrafts()[0]!.draft)
          await act(async () => void held.tabLaunchRefused(next))
          assert.ok(held.heldTabDraft(next) && getModel(layer))
          await act(async () => void removeNewAgentTab(layer, next))
          await settle()
          assert.equal(held.heldTabDraft(next), null)
        } finally {
          measured.mockRestore()
          act(() => root.unmount())
          container.remove()
          resetNewChatDraftsForTests()
          resetRememberedMachineForTests()
        }
      },
    )

    await check('unreachable, unauthorized and workspace-gap machines say their real reason', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = [machine('down', 'Down'), machine('revoked', 'Revoked'), machine('gap', 'Gap')]
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: id !== 'down',
        unreachableReason: id === 'down' ? 'Down is asleep.' : null,
        unauthorized: id === 'revoked',
        scopes: [],
        workspaces: [],
        gaps:
          id === 'gap' ? [{ part: 'workspaces', code: 'scope', message: 'This pairing may not list workspaces.' }] : [],
      })
      const view = await remoteRender()
      await settle()
      // Said on the machine's page, where its folders would be.
      const reasonFor = async (name: string) => {
        const menu = await openMachineMenu(view)
        await click(buttonWithText(menu, name))
        await settle()
        const text = menu.querySelector('[data-sliding-menu-page][data-active="true"]')?.textContent ?? ''
        await click(machineTrigger(view))
        await settle()
        return text
      }
      assert.ok((await reasonFor('Down')).includes('Down is asleep.'), 'unreachable carries the machine’s reason')
      assert.ok(
        /didn’t accept this computer\. Set it up again/.test(await reasonFor('Revoked')),
        'unauthorized says set it up again',
      )
      assert.ok(
        (await reasonFor('Gap')).includes('may not list workspaces'),
        'a scope gap is the gap’s message, never "no workspaces"',
      )
      view.unmount()
    })

    await check(
      'a machine asleep when New chat opened on it is asked again when a folder is picked on its page',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        let awake = true
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: awake,
          unreachableReason: awake ? null : 'Air is asleep.',
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha'), workspace('w2', 'beta')],
          gaps: [],
        })
        // Air is the session's machine, and it is asleep when New chat opens again.
        const first = await remoteRender()
        await settle()
        await pickMachine(first, 'Air', 'beta')
        first.unmount()
        // Asleep: the window's connection to it is gone, and it does not answer a new one.
        awake = false
        const { closeEnvironmentStudio } = await import('../../../studio/environmentStudio')
        closeEnvironmentStudio('tailnet:m1', (dom.window as unknown as { api: never }).api)
        const view = await remoteRender()
        await settle()
        assert.ok(view.text().includes('Unavailable'), 'the machine aimed at is not answering')
        // It wakes, and its page lists its folders again; picking one there asks
        // it again rather than keeping the old "Unavailable".
        awake = true
        await pickMachine(view, 'Air', 'alpha')
        await settle()
        assert.ok(buttonWithText(view.container, 'alpha'), 'the folder picked on its page is the one shown')
        assert.equal(view.text().includes('Unavailable'), false, 'the machine answered this time')
        view.unmount()
      },
    )

    await check(
      'a remote launch carries its attached images as bytes, and refuses a second submit while one is in flight',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        let release: () => void = () => {}
        const view = await remoteRender({
          onLaunchRemote: (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
            return new Promise<void>((resolve) => {
              release = resolve
            })
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        const textarea = composerField(view.container)
        await act(async () => {
          typeIntoComposer(textarea, 'fix the build')
        })

        // Drop an image: it goes with the launch, as the image it is, shrunk
        // the way the chat's composer shrinks one.
        useToastStore.setState({ toasts: [] })
        imageDecoding.decoded = { width: 3136, height: 2352 }
        imageDecoding.encodedBytes = 900
        imageDecoding.drawn.length = 0
        const file = new dom.window.File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })
        const box = textarea.closest('[class*="relative"]')!
        const dropEvent = new dom.window.Event('drop', { bubbles: true, cancelable: true })
        Object.defineProperty(dropEvent, 'dataTransfer', {
          value: { types: ['Files'], items: [{ kind: 'file', getAsFile: () => file }], files: [file] },
        })
        await act(async () => {
          box.dispatchEvent(dropEvent)
        })
        // Reading the image takes several timer hops (decode, encode, read
        // back), so a fixed count of settles lost the race on a loaded CI Mac
        // and Enter launched before the image was staged. Waited for instead:
        // the strip offers to remove it once it is staged.
        for (let i = 0; i < 50 && !view.container.querySelector('[aria-label="Remove shot.png"]'); i += 1) {
          await settle()
        }
        assert.ok(view.container.querySelector('[aria-label="Remove shot.png"]'), 'the dropped image is staged')
        const enter = () =>
          act(async () => {
            textarea.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })

        // One Enter starts, the second is refused while the first is still
        // in flight.
        await enter()
        await enter()
        assert.equal(remoteLaunches.length, 1, 'a second submit during an in-flight remote create is refused')
        assert.equal(
          useToastStore
            .getState()
            .toasts.find((toast) => toast.title === "Attached files aren't supported on remote machines"),
          undefined,
          'an attached image no longer stops a chat on a paired machine',
        )
        assert.equal(
          remoteLaunches[0]?.prompt,
          'fix the build',
          'the words are the words, with no path typed into them',
        )
        const images = remoteLaunches[0]?.images as Array<Record<string, unknown>> | undefined
        assert.equal(images?.length, 1, 'the image goes with the launch')
        assert.equal(images?.[0]?.mediaType, 'image/png')
        assert.equal(images?.[0]?.name, 'shot.png')
        assert.ok(typeof images?.[0]?.dataBase64 === 'string' && images[0].dataBase64.length > 0, 'as its bytes')
        assert.deepEqual(
          imageDecoding.drawn,
          [{ width: 1568, height: 1176 }],
          'drawn at the long edge a vision model uses, not the 3136px it was taken at',
        )
        assert.equal(images?.[0]?.byteLength, 900, 'and those are the bytes that go')
        assert.equal(
          Buffer.from(String(images?.[0]?.dataBase64), 'base64').length,
          900,
          'the shrunk image, not the file as dropped',
        )
        imageDecoding.decoded = { width: 400, height: 300 }
        assert.equal('path' in (images?.[0] ?? {}), false, 'and not as a path on this disk, which names nothing there')
        assert.equal(
          remoteLaunches[0]?.remoteWorkspaceRoot,
          '/srv/alpha',
          'the launch carries the remote folder for provenance',
        )
        assert.equal(remoteLaunches[0]?.remoteWorkspaceName, 'alpha')
        await act(async () => {
          release()
        })
        await settle()
        await enter()
        assert.equal(remoteLaunches.length, 2, 'and is accepted once the first settles')
        view.unmount()
      },
    )

    await check(
      'a remote launch carries attached files from this disk, to be sent up with its first message',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-files', { prompt: 'summarise', files: ['/Users/dev/Desktop/Q3 budget.xlsx'] })
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          initialSelection: { kind: 'conversation' },
          draftKey: 'win-files',
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        useToastStore.setState({ toasts: [] })
        const field = composerField(view.container)
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        assert.equal(remoteLaunches.length, 1, 'launched with the file attached')
        assert.deepEqual(
          remoteLaunches[0]?.files,
          ['/Users/dev/Desktop/Q3 budget.xlsx'],
          'the file goes by its path here',
        )
        assert.equal(remoteLaunches[0]?.prompt, 'summarise', 'and its path is not typed into the words')
        assert.equal(useToastStore.getState().toasts.length, 0, 'nothing is refused')
        view.unmount()
        resetNewChatDraftsForTests()
      },
    )

    await check(
      'a terminal agent on a WSL machine is typed its files as Linux spells this computer’s drives',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-wsl', {
          prompt: 'summarise',
          files: ['C:\\Users\\dev\\Q3 budget.xlsx'],
          images: [{ id: 'i', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 4, path: 'C:\\Temp\\shot.png' }],
        })
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
          ],
          wsl: { available: true },
        }
        try {
          const view = await render({
            initialSelection: { kind: 'general' },
            draftKey: 'win-wsl',
            folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
            projectOptions: [],
            onSelectProject: () => {},
          })
          await settle()
          const field = composerField(view.container)
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          const launch = view.launches.at(-1)
          assert.equal(launch?.hostId, 'wsl:Ubuntu')
          assert.equal(launch?.prompt, "summarise /mnt/c/Temp/shot.png '/mnt/c/Users/dev/Q3 budget.xlsx'")
          view.unmount()
        } finally {
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
          resetNewChatDraftsForTests()
        }
      },
    )

    await check('a paired machine is sent the picked effort', async () => {
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      {
        seedStore()
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-effort', { engine: { cli: 'claude-code', model: null, reasoning: 'high' } })
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          initialSelection: { kind: 'conversation' },
          draftKey: 'win-effort',
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        const engineChip = () =>
          [...view.container.querySelectorAll('button')].find((button) =>
            (button.getAttribute('aria-label') ?? '').startsWith('Engine:'),
          )
        assert.match(engineChip()?.textContent ?? '', /· high/, 'here, the chip names the level')
        await pickMachine(view, 'Air')
        assert.match(engineChip()?.textContent ?? '', /· high/, 'the machine keeps it, and the chip shows the level')
        const field = composerField(view.container)
        await act(async () => {
          typeIntoComposer(field, 'fix the build')
        })
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        assert.equal(remoteLaunches.length, 1)
        assert.equal(remoteLaunches[0]?.effort, 'high')
        view.unmount()
      }
      resetNewChatDraftsForTests()
    })

    await check('picking another machine drops the skills picked from the last one', async () => {
      const { readNewChatDraft, writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      seedStore()
      resetRememberedMachineForTests()
      resetNewChatDraftsForTests()
      const skill = {
        id: 'triage',
        name: 'triage',
        source: 'custom',
        harnesses: [],
        installState: 'installed',
      } as const
      const park = () => writeNewChatDraft('win-skills', { prompt: 'fix it', skills: [skill as never] })
      const kept = () => readNewChatDraft('win-skills')?.skills.map((entry) => entry.id)
      meshConnections = [machine('m1', 'Air'), machine('m2', 'Mini')]
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        scopes: [],
        workspaces: [workspace(`w-${id}`, `alpha-${id}`, '/srv/alpha')],
        gaps: [],
      })
      const open = () => remoteRender({ initialSelection: { kind: 'conversation' }, draftKey: 'win-skills' })
      park()
      let view = await open()
      await settle()
      await pickMachine(view, 'Air')
      assert.deepEqual(kept(), [], 'picked here, not sent to Air')
      view.unmount()

      // The machine that New chat opens on by itself keeps the draft's picks.
      park()
      view = await open()
      await settle()
      assert.ok(machineTrigger(view)?.textContent?.includes('Air'))
      assert.deepEqual(kept(), ['triage'])
      await pickMachine(view, 'Mini')
      assert.deepEqual(kept(), [], 'picked on Air, not sent to Mini')
      view.unmount()
      resetRememberedMachineForTests()
      resetNewChatDraftsForTests()
    })

    await check('a paired machine offers No folder, even with no project open', async () => {
      {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [],
          gaps: [],
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          initialSelection: { kind: 'conversation' },
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        // On the machine's page, with its folders.
        const menu = await openMachineMenu(view)
        await click(buttonWithText(menu, 'Air'))
        await settle()
        const page = menu.querySelector('[data-sliding-menu-page][data-active="true"]')
        assert.ok(page?.querySelector('input[aria-label="A folder on Air"]'), 'with a field for a folder there')
        const row = [...page!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((option) =>
          (option.textContent ?? '').startsWith('No folder'),
        )
        assert.ok(row, 'it is offered')
        {
          await click(row!)
          await settle()
          const field = composerField(view.container)
          await act(async () => {
            typeIntoComposer(field, 'draft a note')
          })
          await act(async () => {
            field.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
            )
          })
          assert.equal(remoteLaunches.length, 1)
          assert.equal(remoteLaunches[0]?.noProject, true)
          assert.equal(remoteLaunches[0]?.remoteWorkspaceRoot, null)
        }
        view.unmount()
      }
    })

    await check('a chat agent can run on a paired machine, and launches there as a chat', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = [machine('m1', 'Air')]
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        scopes: [],
        workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
        gaps: [],
      })
      const remoteLaunches: Array<Record<string, unknown>> = []
      const view = await remoteRender({
        initialSelection: { kind: 'conversation' },
        onLaunchRemote: async (launch: Record<string, unknown>) => {
          remoteLaunches.push(launch)
        },
      })
      await settle()
      assert.ok(machineTrigger(view), 'the machine dropdown is offered for a chat agent')
      await pickMachine(view, 'Air')
      assert.ok(machineTrigger(view)?.textContent?.includes('Air'), 'and a paired machine can be picked')
      const textarea = composerField(view.container)
      await act(async () => {
        typeIntoComposer(textarea, 'fix the build')
      })
      await act(async () => {
        textarea.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })
      await settle()
      assert.equal(view.launches.length, 0, 'nothing starts on this machine')
      assert.equal(remoteLaunches.length, 1, 'the chat travels')
      const launch = remoteLaunches[0]!
      assert.equal(launch.cli, 'claude-code')
      assert.equal(launch.prompt, 'fix the build')
      assert.equal(launch.remoteWorkspaceId, 'w1')
      assert.equal(launch.folder, undefined, 'a project with a chat in its own folder is asked for by that chat')
      view.unmount()
    })

    await check(
      'a project open on a paired machine only through worktree chats starts its chat in the project’s folder',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'pool chat', '/data/projects/.builddog-worktrees/demo/demo-01')],
          gaps: [],
        })
        // The seat's checkout is that chat's worktree, on a branch of its own.
        const readCheckout = machineCheckout
        machineCheckout = (_c, workspaceId) => ({
          ok: true,
          checkout: {
            workspaceId,
            git: true,
            branch: 'agent/pool-01',
            defaultBranch: 'main',
            branches: [{ name: 'agent/pool-01', current: true }],
            worktrees: [],
          },
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          initialSelection: { kind: 'conversation' },
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        await settle()
        machineCheckout = readCheckout
        assert.equal(
          view.container.querySelector('[data-composer-branch]')?.getAttribute('data-composer-branch') ?? null,
          null,
          'the project is not said to be on the branch of the chat it was read from',
        )
        const textarea = composerField(view.container)
        await act(async () => {
          typeIntoComposer(textarea, 'fix the build')
        })
        await act(async () => {
          textarea.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await settle()
        assert.equal(remoteLaunches.length, 1, 'the chat travels')
        const launch = remoteLaunches[0]!
        assert.equal(
          launch.folder,
          '/data/projects/demo',
          'named by the project’s folder: the seat would start it in another chat’s worktree',
        )
        assert.equal(launch.remoteWorkspaceName, 'demo', 'and called by the project’s name')
        assert.equal(launch.remoteWorkspaceRoot, '/data/projects/demo')
        view.unmount()
      },
    )

    await check(
      'a remote target offers every preset and launches on the one the launcher shows, bypass included',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha')],
          gaps: [],
        })
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          permissionPreset: 'bypass',
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        // Picking a machine moves nothing: the chip still reads Bypass, and no
        // row is dimmed for the remote.
        assert.ok(!/Switched permissions/.test(view.text()), 'no narrowing note')
        const menu = await openPermissionsMenu(view, 'Bypass permissions')
        assert.ok(!/Not available/.test(menu.textContent ?? ''), 'no row carries a remote refusal')
        const rows = [...menu.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]')]
        assert.equal(rows.length, 4, 'the switcher lists the four presets')
        assert.deepEqual(
          rows.map((row) => row.disabled),
          [false, false, false, false],
          'every preset is open on a remote machine',
        )
        const checked = rows.find((row) => row.getAttribute('aria-checked') === 'true')!
        assert.equal(checked, rows[2], 'Bypass is the checked row')
        await act(async () => {
          dom.window.document.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          )
        })
        await settle()

        const textarea = composerField(view.container)
        await act(async () => {
          typeIntoComposer(textarea, 'fix the build')
        })
        await act(async () => {
          textarea.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await settle()
        assert.equal(remoteLaunches.length, 1, 'the launch travels')
        assert.equal(
          remoteLaunches[0]?.permissionPreset,
          'bypass',
          'named explicitly, so the far end runs on what this launcher showed',
        )
        view.unmount()
      },
    )

    await check(
      'picking a paired machine makes the launch a chat, and choosing Agent or Terminal after it returns to This device',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: [],
          workspaces: [workspace('w1', 'alpha')],
          gaps: [],
        })
        const checkedKind = async (view: Harness): Promise<string | undefined> => {
          const menu = await openOptions(view)
          const kind = menu?.querySelector('[data-start-as][aria-checked="true"]')?.getAttribute('data-start-as')
          await act(async () => {
            dom.window.document.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
            )
          })
          return kind ?? undefined
        }
        const view = await remoteRender()
        await settle()
        assert.equal(await checkedKind(view), 'general', 'the door opens on Terminal agent, on This device')
        await pickMachine(view, 'Air')
        assert.ok(machineTrigger(view)?.textContent?.includes('Air'), 'the machine is picked')
        assert.equal(
          await checkedKind(view),
          'conversation',
          'and the launch becomes a chat, the one kind that travels',
        )

        await pickKind(view, 'general')
        await settle()
        assert.equal(machineTrigger(view)?.textContent?.trim(), 'This device', 'Agent runs here, so the target returns')

        await pickMachine(view, 'Air')
        assert.equal(await checkedKind(view), 'conversation')
        await pickKind(view, 'terminal')
        await settle()
        // A bare terminal offers no machine at all; back on Chat agent, the
        // target it left behind is This device, not the machine picked before.
        assert.ok(
          [undefined, 'This device'].includes(machineTrigger(view)?.textContent?.trim()),
          'no remote target survives a Terminal pick',
        )
        await pickKind(view, 'conversation')
        await settle()
        assert.equal(machineTrigger(view)?.textContent?.trim(), 'This device', 'and so does Terminal')
        view.unmount()
      },
    )

    // A paired machine that cuts worktrees for a chat started from here: the
    // strip offers the Worktree chip as it does for this device, and a picker
    // of the worktrees the project already has there.
    const worktreeMachineBrowse = (id: string) => ({
      connectionId: id,
      reachable: true,
      unreachableReason: null,
      unauthorized: false,
      scopes: ['workspace:read', 'conversation:operate'],
      workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
      gaps: [],
    })
    const checkoutWithWorktrees = (_c: string, workspaceId: string) => ({
      ok: true,
      checkout: {
        workspaceId,
        git: true,
        branch: 'main',
        defaultBranch: 'main',
        branches: [
          { name: 'main', current: true },
          { name: 'feat/search', current: false },
        ],
        worktrees: [
          { path: '/srv/alpha', branch: 'main', isMain: true },
          { path: '/srv/.builddog-worktrees/alpha/search', branch: 'feat/search', isMain: false },
        ],
      },
    })
    const sendWithEnter = async (view: Harness, text: string) => {
      const field = composerField(view.container)
      await act(async () => {
        typeIntoComposer(field, text)
      })
      await act(async () => {
        field.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })
      await settle()
    }

    await check(
      'a paired machine that cuts worktrees offers the Worktree chip, and a named one rides the launch',
      async () => {
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        seedStore()
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-remote-wt', { prompt: '' })
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = worktreeMachineBrowse
        machineCheckout = checkoutWithWorktrees
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          draftKey: 'win-remote-wt',
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        await settle()
        const chip = view.container.querySelector('[data-worktree-chip]')
        assert.equal(chip?.getAttribute('data-worktree-chip'), 'on', 'the door starts the remote chat in a worktree')
        const nameField = chip?.querySelector<HTMLInputElement>('input')
        assert.ok(nameField, 'and the machine takes a name for it')
        await act(async () => {
          const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
          setter.call(nameField, 'login-fix')
          nameField!.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        })
        assert.equal(
          view.container.querySelector('[data-remote-worktree-trigger="true"]'),
          null,
          'no picker of a branch or worktree to start from: a worktree is cut from the default branch on origin',
        )
        assert.equal(
          view.container.querySelector('[data-composer-branch]'),
          null,
          'nor a branch it is said to be cut from',
        )
        await sendWithEnter(view, 'fix the build')
        assert.equal(remoteLaunches.length, 1, 'the chat travels')
        assert.deepEqual(remoteLaunches[0]?.worktree, { kind: 'new', name: 'login-fix' })
        view.unmount()
        resetNewChatDraftsForTests()
      },
    )

    await check(
      'a paired machine opens the Worktree switch where the project last left it there, and a turn is remembered there',
      async () => {
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        seedStore()
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-remote-mem', { prompt: '' })
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = worktreeMachineBrowse
        machineCheckout = checkoutWithWorktrees
        newChatMemory.worktree.clear()
        newChatMemory.worktree.set('/srv/alpha', false)
        newChatMemory.reads.length = 0
        newChatMemory.writes.length = 0
        try {
          const view = await remoteRender({ draftKey: 'win-remote-mem' })
          await settle()
          assert.equal(view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip'), 'on')
          await pickMachine(view, 'Air')
          await settle()
          const chip = () => view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip')
          assert.ok(
            newChatMemory.reads.some((read) => read.folder === '/srv/alpha' && read.route !== 'local'),
            'the machine the chat will run on is asked, about its folder there',
          )
          assert.equal(chip(), 'off', 'the project was left with No worktree there')
          await click(
            [...view.container.querySelectorAll('button')].find(
              (button) => button.getAttribute('aria-label') === 'Run in a worktree',
            ),
          )
          assert.equal(chip(), 'on')
          assert.equal(newChatMemory.writes.length, 1)
          assert.equal(newChatMemory.writes[0]?.folder, '/srv/alpha')
          assert.notEqual(newChatMemory.writes[0]?.route, 'local', 'remembered on that machine, not this one')
          assert.equal(newChatMemory.writes[0]?.worktree, true)
          view.unmount()
        } finally {
          newChatMemory.worktree.clear()
          resetNewChatDraftsForTests()
        }
      },
    )

    await check('coming back to a machine finds the switch as the person turned it there', async () => {
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      seedStore()
      resetRememberedMachineForTests()
      resetNewChatDraftsForTests()
      writeNewChatDraft('win-return', { prompt: '' })
      meshConnections = [machine('m1', 'Air')]
      machineBrowse = worktreeMachineBrowse
      machineCheckout = checkoutWithWorktrees
      newChatMemory.worktree.clear()
      try {
        const view = await remoteRender({ draftKey: 'win-return' })
        await settle()
        const chip = () => view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip')
        const turn = () =>
          click(
            [...view.container.querySelectorAll('button')].find(
              (button) => button.getAttribute('aria-label') === 'Run in a worktree',
            ),
          )
        assert.equal(chip(), 'on')
        await turn()
        assert.equal(chip(), 'off', 'turned off for this computer’s project')
        await pickMachine(view, 'Air')
        await settle()
        assert.equal(chip(), 'on', 'the other machine’s project opens as it remembers, on')
        await pickMachine(view, 'This device')
        await settle()
        assert.equal(chip(), 'off', 'and back here it is as the person left it')
        view.unmount()
      } finally {
        newChatMemory.worktree.clear()
        resetNewChatDraftsForTests()
      }
    })

    await check(
      'a parked draft with words in it keeps its switch on another machine whose memory says off',
      async () => {
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        seedStore()
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
        writeNewChatDraft('win-remote-draft', { prompt: 'fix the build', worktreeName: '' })
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = worktreeMachineBrowse
        machineCheckout = checkoutWithWorktrees
        newChatMemory.worktree.clear()
        newChatMemory.worktree.set('/srv/alpha', false)
        try {
          const view = await remoteRender({ draftKey: 'win-remote-draft' })
          await settle()
          await pickMachine(view, 'Air')
          await settle()
          assert.equal(
            view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip'),
            'on',
            'the draft was left on, wherever it now runs',
          )
          view.unmount()
        } finally {
          newChatMemory.worktree.clear()
          resetNewChatDraftsForTests()
        }
      },
    )

    await check(
      'a remote chat carries no checkout control, and the branch the panel read rides the launch',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = [machine('m1', 'Air')]
        machineBrowse = (id) => ({
          connectionId: id,
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          scopes: ['workspace:operate', 'conversation:operate'],
          workspaces: [workspace('w1', 'alpha', '/srv/alpha')],
          gaps: [],
        })
        const checkoutReads: string[] = []
        machineCheckout = (_c, workspaceId) => {
          checkoutReads.push(workspaceId)
          return {
            ok: true,
            checkout: {
              workspaceId,
              git: true,
              branch: 'main',
              defaultBranch: 'main',
              branches: [{ name: 'main', current: true }],
              worktrees: [{ path: '/srv/alpha', branch: 'main', isMain: true }],
            },
          }
        }
        const remoteLaunches: Array<Record<string, unknown>> = []
        const view = await remoteRender({
          onLaunchRemote: async (launch: Record<string, unknown>) => {
            remoteLaunches.push(launch)
          },
        })
        await settle()
        await pickMachine(view, 'Air')
        await settle()
        assert.deepEqual(checkoutReads, ['w1'], 'the lone project is picked, and its checkout read once')
        assert.equal(
          view.container.querySelector('[data-checkout-trigger="true"]'),
          null,
          'no checkout chip on the scope line',
        )
        assert.equal(view.container.querySelector('[data-branch-trigger="true"]'), null, 'and no branch picker')

        const textarea = composerField(view.container)
        await act(async () => {
          typeIntoComposer(textarea, 'fix the build')
        })
        await act(async () => {
          textarea.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await settle()
        assert.equal(remoteLaunches.length, 1, 'the chat travels')
        assert.equal(remoteLaunches[0]?.branch, 'main', 'with the branch the panel read, for the row')
        assert.equal('checkout' in (remoteLaunches[0] ?? {}), false, 'and no checkout request')
        assert.equal('worktree' in (remoteLaunches[0] ?? {}), false, 'and no worktree, none being asked for')
        view.unmount()
      },
    )

    await check(
      'with a project in hand the machine list says which machines have it, picking one keeps the project, and This device returns to the local clone',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        const builddog = {
          canonicalKey: 'github.com/acme/builddog',
          remoteUrl: 'git@github.com:acme/builddog.git',
          name: 'builddog',
        }
        localIdentityAnswer = (folderPath) => (folderPath === '/proj' ? builddog : null)
        meshConnections = [machine('m1', 'Air'), machine('m2', 'Mini'), machine('m3', 'Down')]
        const browsed: string[] = []
        machineBrowse = (id) => {
          browsed.push(id)
          return {
            connectionId: id,
            reachable: id !== 'm3',
            unreachableReason: id === 'm3' ? 'Down is asleep.' : null,
            unauthorized: false,
            scopes: ['workspace:operate'],
            workspaces:
              id === 'm1'
                ? [
                    {
                      ...workspace('w1', 'other', '/srv/other'),
                      repository: { canonicalKey: 'github.com/acme/other', remoteUrl: '', name: 'other' },
                    },
                    { ...workspace('w2', 'builddog-air', '/srv/builddog'), repository: builddog },
                  ]
                : [{ ...workspace('w9', 'scratch', '/srv/scratch'), repository: null }],
            gaps: [],
          }
        }
        const selected: string[] = []
        const view = await remoteRender({
          folderPath: '/proj',
          projectOptions: [
            { path: '/proj', label: 'proj' },
            { path: '/other', label: 'other' },
          ],
          onSelectProject: (path: string) => selected.push(path),
        })
        await settle()
        await settle()
        assert.deepEqual(browsed, [], 'nothing is asked until the list is opened')
        const menu = await openMachineMenu(view)
        await settle()
        await settle()
        assert.deepEqual(browsed.sort(), ['m1', 'm2', 'm3'], 'opening the list asks every machine what it holds — once')
        const rowsByName = new Map(
          [...menu.querySelectorAll<HTMLButtonElement>('[data-machine-option="true"]')].map((row) => [
            (row.querySelector('span.block')?.textContent ?? row.textContent ?? '').trim(),
            row,
          ]),
        )
        const air = rowsByName.get('Air')!
        const mini = rowsByName.get('Mini')!
        const down = rowsByName.get('Down')!
        assert.equal(air.getAttribute('data-machine-availability'), 'has')
        assert.equal(air.disabled, false)
        assert.ok(air.textContent?.includes('Has builddog'), `the row names the copy; got: ${air.textContent}`)
        assert.equal(mini.getAttribute('data-machine-availability'), 'lacks')
        // Its folders are still a page away: a folder picked there is the answer.
        assert.equal(mini.disabled, false, 'a machine without the project still slides to its folders')
        assert.ok(
          mini.textContent?.includes('No copy of builddog on Mini'),
          `with the reason; got: ${mini.textContent}`,
        )
        assert.equal(down.disabled, true)
        assert.ok(down.textContent?.includes('Down is asleep.'), 'an unreachable machine carries its reason')
        assert.equal(rowsByName.get('This device')!.disabled, false, 'This device is always open')

        await click(air)
        await settle()
        // The copy of the project in hand leads the machine's folders.
        const airPage = menu.querySelector('[data-sliding-menu-page][data-active="true"]')!
        const first = airPage.querySelector<HTMLButtonElement>('[data-remote-project]')
        assert.equal(first?.getAttribute('data-remote-project'), '/srv/builddog', 'its copy is first')
        await click(first)
        await settle()
        // The chip names the FOLDER, not the chat standing in it: `w2` is a
        // conversation called "builddog-air" open in /srv/builddog, and the
        // project the launch is scoped to is /srv/builddog.
        assert.equal(
          view.container.querySelector('[data-project-trigger="true"]')?.textContent?.trim(),
          'builddog',
          'picking its copy keeps the project',
        )
        assert.equal(browsed.filter((id) => id === 'm1').length, 2, 'the pick re-reads the machine for freshness')

        // Back to This device: the local clone of the same repository is the project.
        await pickMachine(view, 'This device')
        await settle()
        assert.equal(selected.length, 0, 'the door was already on /proj, the local clone, so nothing is re-selected')
        assert.equal(machineTrigger(view)?.textContent?.trim(), 'This device')
        view.unmount()

        // From a remote project to This device when the door is scoped elsewhere.
        resetRememberedMachineForTests()
        const elsewhere = await remoteRender({
          folderPath: '/other',
          projectOptions: [
            { path: '/proj', label: 'proj' },
            { path: '/other', label: 'other' },
          ],
          onSelectProject: (path: string) => selected.push(path),
        })
        await settle()
        // The row is the folder /srv/builddog, whatever the chat standing in it
        // happens to be called over there.
        await pickMachine(elsewhere, 'Air', 'builddog')
        await settle()
        await pickMachine(elsewhere, 'This device')
        await settle()
        assert.deepEqual(selected, ['/proj'], 'This device keeps the project by selecting the open local clone of it')
        elsewhere.unmount()
        localIdentityAnswer = () => null
      },
    )

    // The chip offers both sources: Open a folder… and Import from Git.
    await check('the lifted project chip still opens New chat’s own sources', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      const view = await render({
        folderPath: '/proj',
        projectOptions: [
          { path: '/proj', label: 'proj' },
          { path: '/other', label: 'other' },
        ],
        onSelectProject: () => {},
        onCloneProject: async () => ({ ok: false, message: 'not here' }),
        onBrowseProject: () => {},
      })
      await settle()
      const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
      assert.ok(trigger, 'the scope line still carries the project chip')
      await click(trigger)
      await settle()
      const menu = dom.window.document.querySelector('[role="menu"][aria-label="Folder this agent runs in"]')
      assert.ok(menu, 'the chip opens the shared project menu')
      assert.ok(buttonWithText(menu!, 'Open a folder…'), 'Open a folder… is still offered')
      assert.ok(buttonWithText(menu!, 'Import from Git'), 'and so is the Git import')
      assert.ok(buttonWithText(menu!, 'other'), 'with the open projects above them')
      view.unmount()
    })

    // One list, the project used last first (owner, 2026-10-08): by the later
    // of the last new chat main recorded and the host's own clock, however
    // often the others were used. A project never used keeps the order it came
    // in, open ones before recents, and a recent folder that was a chat's
    // worktree offers its project.
    await check('the project menu is one list, the project used last first, open ones and recents alike', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      const now = Date.now()
      const day = 24 * 60 * 60 * 1000
      const used = (score: number, ago: number) => ({
        score,
        scoredAt: now - ago,
        lastUsedAt: now - ago,
        useCount: Math.ceil(score),
      })
      useWorkspaceStore.setState(
        (state) =>
          ({
            appSettings: {
              ...state.appSettings,
              recentWorkspaceFolders: ['/w/.builddog-worktrees/old-a/pool-01', '/w/.builddog/dog', '/old-b'],
              projectUsage: {
                '/third': used(1, 0),
                '/second': used(9, day),
                '/old-b': used(1, 30 * day),
              },
            },
          }) as never,
      )
      const view = await render({
        folderPath: '/first',
        projectOptions: [
          { path: '/first', label: 'first', lastUsedAt: now - 2 * day },
          { path: '/second', label: 'second' },
          { path: '/third', label: 'third' },
        ],
        onSelectProject: () => {},
        onBrowseProject: () => {},
      })
      await settle()
      const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
      await click(trigger!)
      await settle()
      const menu = dom.window.document.querySelector('[role="menu"][aria-label="Folder this agent runs in"]')!
      const paths = ['/third', '/second', '/first', '/old-b', '/w/old-a']
      const rows = [...menu.querySelectorAll('[role="menuitemradio"]')].map((row) =>
        paths.find((path) => (row.textContent ?? '').endsWith(path)),
      )
      assert.deepEqual(rows, paths, 'by last use; the never-used recent last')
      assert.doesNotMatch(menu.textContent ?? '', /Recent|pool-01/, 'no Recent section, and no worktree folder')
      view.unmount()
      useWorkspaceStore.setState(
        (state) =>
          ({
            appSettings: { ...state.appSettings, recentWorkspaceFolders: [], projectUsage: {} },
          }) as never,
      )
    })

    // A chat's worktree is how it is isolated, not a place the person chose:
    // the chip names the project it was cut from, never the slot.
    await check('the project chip names a worktree folder by its project, not the slot', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      const view = await render({
        folderPath: '/w/.builddog-worktrees/app/pool-01',
        projectOptions: [{ path: '/w/app', label: 'app' }],
        onSelectProject: () => {},
        onBrowseProject: () => {},
      })
      await settle()
      const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
      assert.ok(trigger, 'the scope line carries the project chip')
      assert.match(trigger!.textContent ?? '', /\bapp\b/u)
      assert.doesNotMatch(trigger!.textContent ?? '', /pool-01/u)
      view.unmount()
    })

    // ── One colour per project, on the scope line ────────────────────────────
    // Owner ruling 2026-09-09, backlog item
    // `one-colour-per-project-on-the-folder-glyph`, decision 7: "I keep opening
    // up a new chat and forgetting to pick the project." The fix is that a chosen
    // project and no project stop LOOKING alike — a solid folder in the project's
    // own hue against a dashed, colourless one reading "Choose a folder".

    // The glyph is the first svg inside the control; the chevron follows it. Its
    // hue is the angle it carries, or null when it wears none.
    const glyphMark = (el: Element | null | undefined): number | null => {
      const hue = el?.querySelector('svg')?.getAttribute('data-project-hue')
      return hue === null || hue === undefined ? null : Number(hue)
    }
    const glyphIsUnfiled = (el: Element | null | undefined): boolean => {
      const glyph = el?.querySelector('svg')
      return Boolean(glyph?.querySelector('path')?.getAttribute('stroke-dasharray'))
    }
    const seedColours = (): void => {
      useWorkspaceStore.setState(
        (state) =>
          ({
            appSettings: { ...state.appSettings, projectColors: {} },
          }) as never,
      )
    }

    await check(
      'the scope line wears the project’s colour, and no project at all wears the dashed folder',
      async () => {
        seedStore()
        seedColours()
        resetRememberedMachineForTests()
        meshConnections = []
        const builddog = {
          canonicalKey: 'github.com/acme/builddog',
          remoteUrl: 'git@github.com:acme/builddog.git',
          name: 'builddog',
        }
        localIdentityAnswer = (folderPath) => (folderPath === '/proj' ? builddog : null)

        const view = await render({
          folderPath: '/proj',
          projectOptions: [
            { path: '/proj', label: 'proj' },
            { path: '/other', label: 'other' },
          ],
          onSelectProject: () => {},
          onBrowseProject: () => {},
        })
        await settle()
        await settle()
        const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
        const mark = glyphMark(trigger)
        assert.ok(
          mark,
          `the chosen project’s chip carries a hue; got class ${trigger?.querySelector('svg')?.getAttribute('class')}`,
        )
        assert.equal(glyphIsUnfiled(trigger), false, 'and a solid folder, because this IS a project')
        // The hue is hashed from the REPOSITORY key, not the folder: two clones of
        // one repo are one project and one hue. Derived, so nothing
        // is written — the map holds only what a person chose.
        assert.equal(
          mark,
          projectHue('repo:github.com/acme/builddog'),
          'the chip wears the hue hashed from the repository key',
        )
        assert.deepEqual(useWorkspaceStore.getState().appSettings.projectColors ?? {}, {}, 'and nothing is stored')
        // The list is where a person chooses BETWEEN projects, so the rows carry
        // their own colours rather than only the chip that opened them.
        await click(trigger)
        await settle()
        const menu = dom.window.document.querySelector('[role="menu"][aria-label="Folder this agent runs in"]')
        assert.ok(menu, 'the chip opens the project menu')
        const chosenRow = [...menu!.querySelectorAll('[role="menuitemradio"]')].find((row) =>
          (row.textContent ?? '').includes('/proj'),
        )
        assert.equal(glyphMark(chosenRow), mark, 'the row for the chosen project wears the same hue as the chip')
        view.unmount()

        // No project at all: the dashed, colourless folder and the words that say
        // there is a choice to make. And no hint text under it — the owner cut that.
        seedColours()
        const empty = await render({
          folderPath: null,
          projectOptions: [],
          onSelectProject: () => {},
          onBrowseProject: () => {},
        })
        await settle()
        const emptyTrigger = empty.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
        assert.ok(emptyTrigger?.textContent?.includes('Choose a folder'), 'it says there is a project to choose')
        assert.equal(glyphMark(emptyTrigger), null, 'no folder is not a project, so it has no hue')
        assert.equal(
          glyphIsUnfiled(emptyTrigger),
          true,
          'and the outline is dashed, not a solid folder waiting on a colour',
        )
        assert.deepEqual(
          useWorkspaceStore.getState().appSettings.projectColors,
          {},
          'and nothing was written: an unfiled chat is not a project',
        )
        empty.unmount()
        localIdentityAnswer = () => null
      },
    )

    await check('the same repository on a paired machine wears the same hue as the local clone', async () => {
      seedStore()
      seedColours()
      resetRememberedMachineForTests()
      const builddog = {
        canonicalKey: 'github.com/acme/builddog',
        remoteUrl: 'git@github.com:acme/builddog.git',
        name: 'builddog',
      }
      localIdentityAnswer = (folderPath) => (folderPath === '/proj' ? builddog : null)
      meshConnections = [machine('m1', 'Air')]
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        scopes: ['workspace:operate'],
        workspaces: [
          {
            ...workspace('w1', 'other', '/srv/other'),
            repository: { canonicalKey: 'github.com/acme/other', remoteUrl: '', name: 'other' },
          },
          { ...workspace('w2', 'builddog-air', '/srv/builddog'), repository: builddog },
        ],
        gaps: [],
      })
      const view = await remoteRender()
      await settle()
      await settle()
      const localMark = glyphMark(view.container.querySelector('[data-project-trigger="true"]'))
      assert.ok(localMark, 'the local clone has a hue to match')

      await pickMachine(view, 'Air', 'builddog')
      await settle()
      await settle()
      // Two projects on the Air, one of them the repository in hand.
      const remoteTrigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
      assert.equal(
        remoteTrigger?.textContent?.trim(),
        'builddog',
        `the remote copy is the picked project; got ${remoteTrigger?.textContent}`,
      )
      assert.equal(
        glyphMark(remoteTrigger),
        localMark,
        'and it wears the SAME hue: the machine is a glyph on the line, never a second colour',
      )
      assert.equal(glyphIsUnfiled(remoteTrigger), false, 'a picked remote project is a project')

      // The machine's own list is where a person picks one project out of a
      // dozen, so its rows carry the hues too — and the row for the repository
      // open here is the colour it is here.
      await click(remoteTrigger)
      await settle()
      const remoteMenu = dom.window.document.querySelector('[role="menu"][aria-label="Folder on Air"]')!
      const rows = [...remoteMenu.querySelectorAll('[role="menuitemradio"]')]
      // The rows are FOLDERS: /srv/builddog and /srv/other, not the chats
      // standing in them.
      const twinRow = rows.find((row) => (row.textContent ?? '').includes('/srv/builddog'))
      const strangerRow = rows.find((row) => (row.textContent ?? '').includes('/srv/other'))
      assert.equal(glyphMark(twinRow), localMark, 'the row for the repository open here wears the hue it wears here')
      assert.equal(
        glyphMark(strangerRow),
        projectHue('repo:github.com/acme/other'),
        'a repository this app has never opened still has its hue: it is hashed from the name, not handed out on sight',
      )
      view.unmount()
      localIdentityAnswer = () => null
      meshConnections = []
    })

    await check(
      'every state of the scope line wears the hue: the plain line, a folder with no remote, and a recent clone of the open project',
      async () => {
        seedStore()
        seedColours()
        resetRememberedMachineForTests()
        meshConnections = []
        const builddog = {
          canonicalKey: 'github.com/acme/builddog',
          remoteUrl: 'git@github.com:acme/builddog.git',
          name: 'builddog',
        }
        localIdentityAnswer = (folderPath) => (folderPath === '/proj' || folderPath === '/clone' ? builddog : null)

        // The tab strip's "+": the project is a fact rather than a choice, so the
        // strip names it as a line and not a control — and it still wears the
        // colour, or the hue stops being how you tell one project from another.
        const fixed = await render({ folderPath: '/proj' })
        await settle()
        await settle()
        const line = fixed.container.querySelector<HTMLElement>('[data-composer-strip] [data-project-line="true"]')
        assert.ok(line, 'the plain scope line is there')
        assert.equal(
          fixed.container.querySelector('[data-project-trigger="true"]'),
          null,
          'and it is a line, not a chip — this host offers no choice it cannot honour',
        )
        const fixedMark = glyphMark(line)
        assert.ok(
          fixedMark,
          `the plain line carries the hue too; got ${line?.querySelector('svg')?.getAttribute('class')}`,
        )
        assert.equal(glyphIsUnfiled(line), false, 'and a solid folder')
        fixed.unmount()

        // A folder with no remote is still a project — keyed by its path, because
        // that is the only identity it has. It must not stay colourless.
        seedColours()
        const noRemote = await render({
          folderPath: '/plain',
          projectOptions: [{ path: '/plain', label: 'plain' }],
          onSelectProject: () => {},
        })
        await settle()
        await settle()
        const noRemoteMark = glyphMark(noRemote.container.querySelector('[data-project-trigger="true"]'))
        assert.equal(
          noRemoteMark,
          projectHue('folder:/plain'),
          'a folder with no remote wears the hue of its folder key once its identity read has ANSWERED',
        )
        noRemote.unmount()

        // A recent clone of the OPEN project is the same project, so it is the same
        // hue — a grey row beside its blue twin is exactly the confusion the colour
        // exists to end. The recents are the picker's own rows, so it asks for
        // their identities itself.
        seedColours()
        useWorkspaceStore.setState(
          (state) =>
            ({
              appSettings: { ...state.appSettings, recentWorkspaceFolders: ['/clone'] },
            }) as never,
        )
        const view = await render({
          folderPath: '/proj',
          projectOptions: [{ path: '/proj', label: 'proj' }],
          onSelectProject: () => {},
          onBrowseProject: () => {},
        })
        await settle()
        await settle()
        const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
        const mark = glyphMark(trigger)
        assert.ok(mark, 'the open clone has a hue')
        await click(trigger)
        await settle()
        await settle()
        const menu = dom.window.document.querySelector('[role="menu"][aria-label="Folder this agent runs in"]')!
        const recentRow = [...menu.querySelectorAll('[role="menuitemradio"]')].find((row) =>
          (row.textContent ?? '').includes('/clone'),
        )
        assert.ok(recentRow, 'the recent folder is offered')
        assert.equal(
          glyphMark(recentRow),
          mark,
          'and it wears the same hue as the open clone: one repository is one project',
        )
        assert.equal(
          mark,
          projectHue('repo:github.com/acme/builddog'),
          'because both clones read ONE key: the repository’s',
        )
        view.unmount()
        useWorkspaceStore.setState(
          (state) =>
            ({
              appSettings: { ...state.appSettings, recentWorkspaceFolders: [] },
            }) as never,
        )
        localIdentityAnswer = () => null
      },
    )

    await check('a remote project the machine could not identify takes no hue and no key', async () => {
      seedStore()
      seedColours()
      resetRememberedMachineForTests()
      // No identity on this disk either, so the machine list has no project to
      // filter by and the Air is pickable; the point of the check is what happens
      // to the REMOTE key, not to the local one.
      localIdentityAnswer = () => null
      meshConnections = [machine('m1', 'Air')]
      // One workspace, so it is picked without a click — and its machine reported
      // no repository, which is what an older peer and a non-repo folder both do.
      machineBrowse = (id) => ({
        connectionId: id,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        scopes: ['workspace:operate'],
        workspaces: [{ ...workspace('w1', 'mystery', '/srv/mystery'), repository: null }],
        gaps: [],
      })
      const view = await remoteRender()
      await settle()
      await settle()
      const before = { ...useWorkspaceStore.getState().appSettings.projectColors }
      await pickMachine(view, 'Air')
      await settle()
      await settle()
      const trigger = view.container.querySelector<HTMLButtonElement>('[data-project-trigger="true"]')
      assert.ok(trigger?.textContent?.includes('mystery'), `the lone project is picked; got ${trigger?.textContent}`)
      assert.equal(
        glyphMark(trigger),
        null,
        'with no hue: its path is a path on ANOTHER disk, never a key this one can match',
      )
      assert.equal(
        glyphIsUnfiled(trigger),
        false,
        'and a solid glyph, not the dashed one — there IS a folder, we just cannot say which repository it is',
      )
      assert.deepEqual(
        useWorkspaceStore.getState().appSettings.projectColors,
        before,
        'and no hue was burned on a key nothing will ever resolve to again',
      )
      view.unmount()
      localIdentityAnswer = () => null
      meshConnections = []
    })

    await check('the local access menu walks with the arrows and selects on Enter', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      const view = await render({ permissionPreset: 'none' })
      const menu = await openPermissionsMenu(view, 'Own settings')
      const rows = [...menu.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]')]
      assert.equal(rows.length, 4, 'four presets: Manual, Auto, Bypass and Own settings')
      assert.ok(rows[0]?.textContent?.startsWith('Manual'), 'the strictest leads')
      assert.ok(rows[1]?.textContent?.startsWith('Auto'), 'Auto follows')
      assert.ok(rows[2]?.textContent?.startsWith('Bypass permissions'), 'then Bypass')
      assert.ok(rows[3]?.textContent?.startsWith('Own settings'), 'and the no-flag row closes the list')
      assert.equal(dom.window.document.activeElement, rows[3], 'focus opens on the checked row')
      const key = (el: Element, k: string) =>
        act(async () => {
          el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
        })
      await key(rows[3]!, 'ArrowDown')
      assert.equal(dom.window.document.activeElement, rows[0], 'ArrowDown wraps to the start')
      await key(rows[0]!, 'ArrowUp')
      assert.equal(dom.window.document.activeElement, rows[3], 'ArrowUp wraps to the end')
      await key(rows[3]!, 'Home')
      await key(rows[0]!, 'Enter')
      assert.equal(
        storedCliPermissionPreset('claude-code'),
        'manual',
        'Enter selects the focused row, and the pick is remembered for the CLI it was made on',
      )
      view.unmount()
    })

    // One permission mode per CLI, not per model (owner ruling 2026-09-24):
    // choosing Bypass while one Claude model is highlighted is choosing it for
    // every Claude model, it outlives the app, and Codex keeps its own.
    await check(
      'a permission pick on one model applies to every model of that CLI, is read back by a fresh panel, and leaves Codex alone',
      async () => {
        const claude = {
          id: 'claude-code',
          displayName: 'Claude Code',
          source: 'bundled',
          version: 1,
          binary: 'claude',
          resumeSession: true,
          sessionIdFromCaller: true,
          modelSelection: { allowCustomId: true },
          reasoningSelection: { levels: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] },
        }
        const codex = {
          id: 'codex',
          displayName: 'Codex',
          source: 'bundled',
          version: 1,
          binary: 'codex',
          resumeSession: true,
          sessionIdFromCaller: true,
          modelSelection: { allowCustomId: true },
          reasoningSelection: { levels: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }], default: 'medium' },
        }
        const models = {
          'claude-code': [
            { id: 'claude-opus-5', label: 'Opus 5' },
            { id: 'claude-sonnet-5', label: 'Sonnet 5' },
          ],
          codex: [
            { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
            { id: 'gpt-6-astra', label: 'GPT-6-Astra' },
          ],
        }
        seedStore({ plugins: [claude, codex], models })
        const modelRow = (label: string) =>
          [...dom.window.document.querySelectorAll('[data-model-row="true"]')].find((row) =>
            (row.textContent ?? '').includes(label),
          )
        const hover = async (label: string) => {
          const row = modelRow(label)
          assert.ok(row, `the ${label} row is in the picker`)
          await act(async () => {
            row!.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
          })
        }
        const chip = (label: string) => dom.window.document.querySelector(`[aria-label="Permissions: ${label}"]`)
        const tab = (name: string) =>
          [...dom.window.document.querySelectorAll('button')].find(
            (button) => button.getAttribute('role') === 'radio' && button.getAttribute('aria-label') === name,
          )

        const view = await render({ permissionPreset: 'none' })
        await click(engineChip(view))
        await hover('Opus 5')
        await click(chip('Own settings') as HTMLElement)
        const bypass = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]')].find(
          (row) => row.textContent?.startsWith('Bypass'),
        )
        await click(bypass)
        assert.equal(storedCliPermissionPreset('claude-code'), 'bypass', 'the pick is stored for Claude Code')

        await hover('Sonnet 5')
        assert.ok(chip('Bypass permissions'), 'Sonnet shows the Bypass that was chosen on Opus')
        await click(tab('Codex'))
        await hover('GPT-5.6 Sol')
        assert.ok(chip('Own settings'), 'Codex keeps its own value, the app-wide default it never moved from')
        assert.equal(chip('YOLO'), null, 'and does not inherit Claude’s bypass')
        assert.equal(storedCliPermissionPreset('codex'), undefined)
        view.unmount()

        // A fresh panel reads the choice back from the launch-settings read
        // model, which is what main's record fills on every window's boot.
        const again = await render({ permissionPreset: 'none' })
        await click(engineChip(again))
        await click(tab('Claude Code'))
        await hover('Sonnet 5')
        assert.ok(chip('Bypass permissions'), 'the Claude Code choice survives the reload')
        const sonnet = modelRow('Sonnet 5')
        await act(async () => {
          sonnet!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        const start = [...again.container.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === 'Start agent',
        )
        await click(start)
        assert.equal(again.launches[0]?.cli, 'claude-code')
        assert.equal(again.launches[0]?.model, 'claude-sonnet-5')
        assert.equal(
          resolveCliPermissionPreset('claude-code', 'none'),
          'bypass',
          'and the launch host resolves Bypass for a model it was never chosen on',
        )
        again.unmount()
      },
    )

    // ── The parked draft ─────────────────
    // The door's surface seeds from the draft parked under its key and writes
    // every change back, so an unmount from any direction loses nothing; the
    // host, not the surface, decides when the draft is forgotten.
    await check(
      'with a draft key the surface resumes the parked prompt and images, and writes changes through',
      async () => {
        const { readNewChatDraft, writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        resetNewChatDraftsForTests()
        const shot = { id: 'img-1', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 4, path: '/tmp/shot.png' }
        writeNewChatDraft('win-1', { prompt: 'review the auth flow', images: [shot], folderPath: '/w/app' })
        const view = await render({ draftKey: 'win-1' })
        const textarea = composerField(view.container)
        assert.equal(composerText(textarea), 'review the auth flow', 'the parked words are back in the box')
        assert.ok(view.container.querySelector('img[src^="data:image/png"]'), 'and so is the pasted screenshot')
        await act(async () => {
          typeIntoComposer(textarea, 'review the auth flow, then the session store')
        })
        assert.equal(
          readNewChatDraft('win-1')?.prompt,
          'review the auth flow, then the session store',
          'typing is parked as it happens',
        )
        assert.equal(
          readNewChatDraft('win-1')?.folderPath,
          '/w/app',
          'the surface never touches the scope the host owns',
        )
        view.unmount()
        assert.equal(
          readNewChatDraft('win-1')?.prompt,
          'review the auth flow, then the session store',
          "unmounting forgets nothing — forgetting is the host's call",
        )
        resetNewChatDraftsForTests()
      },
    )

    // A draft can also carry the ENGINE its pick was made on, for the one caller
    // that picks a row and deliberately stores nothing: a card's `Go` picker.
    // Choosing how to run one card must not move the
    // engine of the next New chat, so the row travels in the draft instead — and
    // the door has to open standing on it and launch it, or the pick is lost
    // between the press and the composer.
    await check('a draft carrying an engine opens the door on that row and launches it, storing nothing', async () => {
      seedStore()
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      const { useWorkspaceStore } = await import('../../../store/workspaceStore')
      resetNewChatDraftsForTests()
      writeNewChatDraft('win-1', {
        prompt: 'set up the design system',
        folderPath: '/w/app',
        selection: { kind: 'general' },
        engine: { cli: 'claude-code', model: 'a-parked-model', reasoning: 'high' },
      })
      const view = await render({ draftKey: 'win-1' })
      const engine = [...view.container.querySelectorAll('button')].find((button) =>
        (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
      )
      assert.ok(
        (engine?.getAttribute('aria-label') ?? '').includes('a-parked-model'),
        'the door opens standing on the row the draft carried',
      )
      const start = [...view.container.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === 'Start agent',
      )
      await act(async () => {
        start!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(view.launches[0]?.model, 'a-parked-model', 'and launches on it')
      assert.equal(view.launches[0]?.reasoning, 'high', 'at the effort that was chosen with it')
      assert.equal(
        useWorkspaceStore.getState().appSettings.lastSelectedAgentModel,
        null,
        'and standing on a parked row writes no remembered engine of its own',
      )
      view.unmount()
      resetNewChatDraftsForTests()
    })

    await check('without a draft key the surface keeps its per-tab state and parks nothing', async () => {
      const { readNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const view = await render()
      const textarea = composerField(view.container)
      assert.equal(composerText(textarea), '')
      await act(async () => {
        typeIntoComposer(textarea, 'tab-local words')
      })
      assert.equal(readNewChatDraft('win-1'), null, 'the tab-strip host has no draft')
      view.unmount()
    })

    // ── Pasting an image's path ───────────────────────────────────────────────
    // A screenshot tool puts the file's path on the clipboard, and that file is
    // a temporary copy cleared minutes later: the paste reads the bytes then,
    // and only an unreadable one is left as the text it was.
    await check('an outside image path attaches; a project one or an unreadable one stays text', async () => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const readPaths: string[] = []
      api.readImageDataUrl = async (path: string) => {
        readPaths.push(path)
        if (path.includes('gone')) throw new Error('ENOENT: no such file or directory')
        return 'data:image/png;base64,iVBORw0K'
      }
      const view = await render()
      const textarea = composerField(view.container)
      const paste = async (text: string) => {
        const event = new dom.window.Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'clipboardData', {
          value: { items: [], files: [], types: ['text/plain'], getData: () => text },
        })
        await act(async () => {
          textarea.dispatchEvent(event)
        })
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
        return event
      }
      const attached = await paste("'/var/folders/x1/T/TemporaryItems/Screenshot 2026-09-27 at 22.41.31.png'")
      assert.equal(attached.defaultPrevented, true)
      assert.deepEqual(readPaths, ['/var/folders/x1/T/TemporaryItems/Screenshot 2026-09-27 at 22.41.31.png'])
      assert.ok(view.container.querySelector('img[src^="data:image/png"]'), 'the image is on the box, not its path')
      assert.equal(composerText(textarea), '')

      await paste('/Users/dev/gone.png')
      assert.equal(composerText(textarea), '/Users/dev/gone.png', 'an unreadable path is typed after all')
      assert.match(view.container.textContent ?? '', /Couldn't attach gone\.png: the file no longer exists\./)

      // An image of the project itself is a file the agent can open: the path
      // is what the prompt is about, so it is typed like any other text.
      readPaths.length = 0
      await paste('/proj/public/logo.png')
      assert.equal(composerText(textarea), '/Users/dev/gone.png/proj/public/logo.png', 'a project path is typed')
      assert.deepEqual(readPaths, [])
      delete api.readImageDataUrl
      view.unmount()
    })

    // ── Scheduled agents ────────────────────────────────────────────────────
    // The door's switch makes the launch a scheduled agent: the same launch,
    // saved with the schedule in the tray, rather than started.

    const scheduleDoor = async (extra: Record<string, unknown> = {}) => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const drafts: Array<Record<string, unknown>> = []
      api.createScheduledAgent = async (draft: Record<string, unknown>) => {
        drafts.push(draft)
        return { ok: true, agent: { ...draft, id: 'sa-1', nextRunAt: null } }
      }
      const scheduled: unknown[] = []
      const view = await render({
        initialSelection: { kind: 'conversation' },
        folderPath: '/proj',
        projectOptions: [],
        onSelectProject: () => {},
        onBrowseProject: () => {},
        onScheduled: (agent: unknown) => scheduled.push(agent),
        ...extra,
      })
      const type = async (text: string) => {
        const field = composerField(view.container)
        await act(async () => {
          typeIntoComposer(field, text)
        })
        return field
      }
      const enter = async (field: HTMLElement) => {
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      }
      return { view, drafts, scheduled, type, enter }
    }

    const settlePicker = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const skillRow = (id: string) =>
      dom.window.document.querySelector<HTMLElement>(`[data-skill-row="${id}"]`) ?? undefined

    // The Schedule row of the "+" menu, and whether it can be picked.
    const scheduleRow = async (view: Harness): Promise<HTMLElement | null> => {
      const menu = await openOptions(view)
      return menu?.querySelector<HTMLElement>('[data-composer-schedule="true"]') ?? null
    }
    const clickIn = async (target: Element | null | undefined) => {
      assert.ok(target, 'the control is there')
      await act(async () => {
        target.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }
    // Schedule from the "+": the row slides to its page, Custom… to the day
    // and time (the next whole hour, once), and Schedule sets it.
    const scheduleOnce = async (view: Harness) => {
      const row = await scheduleRow(view)
      await clickIn(row)
      const menu = dom.window.document.querySelector('[aria-label="Options"][role="menu"]')
      await clickIn(menu?.querySelector('[data-schedule-custom="true"]'))
      await clickIn(menu?.querySelector('[data-schedule-commit="true"]'))
    }
    // Don't schedule, from the same page.
    const stopScheduling = async (view: Harness) => {
      await clickIn(await scheduleRow(view))
      await clickIn(
        dom.window.document.querySelector('[aria-label="Options"][role="menu"] [data-schedule-clear="true"]'),
      )
    }
    const sendButton = (view: Harness): HTMLElement | undefined =>
      [...view.container.querySelectorAll<HTMLElement>('[data-new-chat-composer] button')].pop()

    await check('no Schedule on a machine whose policy lets nothing run at a set time', async () => {
      seedStore()
      resetRememberedMachineForTests()
      const offered = async () => {
        const door = await scheduleDoor()
        await settle()
        const row = await scheduleRow(door.view)
        door.view.unmount()
        return row !== null
      }
      assert.equal(await offered(), true)
      machinePolicy.managed = {
        policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
        organization: 'Acme',
        supportUrl: null,
      }
      try {
        assert.equal(await offered(), false)
      } finally {
        machinePolicy.managed = null
      }
    })

    await check(
      'a chat agent in a WSL distribution is scheduled on that distribution, by its folder, and run by its scheduler',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
          ],
          wsl: { available: true },
        }
        const made: Array<{ connectionId: string; params: Record<string, unknown> }> = []
        pairedStudio.answers['schedules.create'] = (params, connectionId) => {
          made.push({ connectionId, params })
          return {
            schedule: {
              id: 'sa-ubuntu',
              prompt: params.prompt,
              schedule: { cron: params.cron, timezone: params.timezone, once: params.once },
              folderPath: '/home/dev/repo',
              cli: params.cli,
            },
          }
        }
        try {
          const door = await scheduleDoor({ folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' })
          await settle()
          assert.equal(machineTrigger(door.view)?.textContent?.trim(), 'WSL: Ubuntu', 'the folder names its machine')
          await scheduleOnce(door.view)
          const field = await door.type('Triage the new issues.')
          await door.enter(field)
          await settle()
          assert.equal(door.drafts.length, 0, 'not saved in this desktop’s store, whose runtime would refuse it')
          assert.equal(door.view.launches.length, 0, 'and nothing is started now')
          assert.equal(made.length, 1, 'made on the distribution')
          assert.equal(made[0]!.connectionId, 'wsl:Ubuntu', 'addressed to its BuildDog server, by its route')
          assert.equal(made[0]!.params.workspaceRoot, '/home/dev/repo', 'in its folder, as the distribution spells it')
          assert.equal(made[0]!.params.prompt, 'Triage the new issues.')
          assert.equal(made[0]!.params.cli, 'claude-code')
          assert.equal(typeof made[0]!.params.once, 'number', 'once, at the time picked')
          assert.equal(door.scheduled.length, 1, 'and the host hears of it')
          door.view.unmount()
        } finally {
          delete pairedStudio.answers['schedules.create']
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      'a schedule that a WSL distribution could not take names the distribution by the name that the owner gave it',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
          ],
          wsl: { available: true },
        }
        useWorkspaceStore.setState((state) => ({
          appSettings: { ...state.appSettings, machineMarks: { 'wsl:Ubuntu': { name: 'Work Linux' } } },
        }))
        pairedStudio.answers['schedules.create'] = () => {
          throw new StudioError('unavailable', 'The connection closed.')
        }
        try {
          const door = await scheduleDoor({ folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' })
          await settle()
          await scheduleOnce(door.view)
          useToastStore.setState({ toasts: [] })
          const field = await door.type('Triage the new issues.')
          await door.enter(field)
          await settle()
          const said = useToastStore
            .getState()
            .toasts.map((toast) => `${toast.title} ${toast.description ?? ''}`)
            .join('\n')
          assert.match(said, /Work Linux/u, 'the toast names the distribution as the window does')
          assert.doesNotMatch(said, /WSL: Ubuntu/u)
          door.view.unmount()
        } finally {
          delete pairedStudio.answers['schedules.create']
          useWorkspaceStore.setState((state) => ({ appSettings: { ...state.appSettings, machineMarks: {} } }))
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
        }
      },
    )

    // A schedule keeps its pictures and files: they go with it as
    // attachments, sent up to the machine that keeps it, never typed into
    // its words as paths on this computer.
    await check('a schedule here sends its picture and file with it, and types no path into its words', async () => {
      seedStore()
      const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      writeNewChatDraft('sched-files', {
        prompt: '',
        files: ['/Users/dev/spec.md'],
        images: [
          {
            id: 'i',
            mediaType: 'image/png',
            dataBase64: 'AAAA',
            byteLength: 3,
            path: '/tmp/image-Ab12Cd/shot.png',
            name: 'shot.png',
          },
        ],
      })
      const door = await scheduleDoor({ draftKey: 'sched-files' })
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const sent: unknown[] = []
      api.createScheduledAgent = async (draft: Record<string, unknown>, files: unknown) => {
        door.drafts.push(draft)
        sent.push(files)
        return { ok: true, agent: { ...draft, id: 'sa-1', nextRunAt: null } }
      }
      try {
        await scheduleOnce(door.view)
        const field = await door.type('Compare the page with the spec.')
        await door.enter(field)
        assert.equal(door.drafts.length, 1)
        assert.equal(door.drafts[0]!.prompt, 'Compare the page with the spec.', 'no path is typed into it')
        assert.deepEqual(sent[0], [
          { kind: 'picture', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 3, name: 'shot.png' },
          { kind: 'file', path: '/Users/dev/spec.md' },
        ])
      } finally {
        door.view.unmount()
        resetNewChatDraftsForTests()
      }
    })

    await check(
      'a schedule in a WSL distribution sends its pictures and files up to it, with the distribution’s own skills',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        meshConnections = []
        const { writeNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
        resetNewChatDraftsForTests()
        writeNewChatDraft('wsl-files', {
          prompt: '',
          files: ['C:\\Users\\dev\\spec.md'],
          images: [{ id: 'i', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 3, path: 'C:\\Temp\\shot.png' }],
        })
        hostsAnswer = {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
          ],
          wsl: { available: true },
        }
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        api.readAttachedFile = async (path: string) => ({
          ok: true,
          name: path.split('\\').pop(),
          dataBase64: 'IyBTcGVj',
        })
        let uploads = 0
        const begun: Array<Record<string, unknown>> = []
        pairedStudio.answers['uploads.begin'] = (params) => {
          begun.push(params)
          return { uploadId: `up-${++uploads}`, chunkBytes: 512 * 1024 }
        }
        pairedStudio.answers['uploads.append'] = () => ({ received: 3 })
        pairedStudio.answers['workspaces.extensions'] = () => ({
          skills: [{ id: 'triage', name: 'triage', source: 'custom' }],
          servers: [],
        })
        const made: Array<{ connectionId: string; params: Record<string, unknown> }> = []
        pairedStudio.answers['schedules.create'] = (params, connectionId) => {
          made.push({ connectionId, params })
          return {
            schedule: {
              id: 'sa-ubuntu',
              prompt: params.prompt,
              schedule: { cron: params.cron, timezone: params.timezone, once: params.once },
              folderPath: '/home/dev/repo',
              cli: params.cli,
            },
          }
        }
        try {
          const door = await scheduleDoor({
            draftKey: 'wsl-files',
            folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
          })
          await settle()
          await scheduleOnce(door.view)
          const field = await door.type('/')
          await settlePicker()
          assert.ok(skillRow('triage'), 'the distribution’s own skill is offered')
          await act(async () => {
            skillRow('triage')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
          })
          await settlePicker()
          await act(async () => typeIntoComposer(field, 'Compare the page with the spec.'))
          await door.enter(field)
          await settle()
          assert.equal(made.length, 1, 'made on the distribution')
          const params = made[0]!.params
          assert.equal(made[0]!.connectionId, 'wsl:Ubuntu')
          assert.equal(params.prompt, 'Compare the page with the spec.', 'no path of this computer’s is typed into it')
          assert.deepEqual(params.attachments, [{ uploadId: 'up-1' }, { uploadId: 'up-2' }])
          assert.deepEqual(
            begun.map((entry) => entry.purpose ?? 'picture'),
            ['picture', 'attachment'],
            'the picture goes as a picture, the file as a file',
          )
          assert.deepEqual(params.skills, ['triage'], 'with the skill picked from its list')
          const extensions = pairedStudio.calls.find((call) => call.method === 'workspaces.extensions')
          assert.equal(extensions?.connectionId, 'wsl:Ubuntu', 'its skills are asked of its own server')
          assert.equal(extensions?.params.workspaceRoot, '/home/dev/repo', 'for the folder picked, as it spells it')
          door.view.unmount()
        } finally {
          for (const method of ['schedules.create', 'uploads.begin', 'uploads.append', 'workspaces.extensions'])
            delete pairedStudio.answers[method]
          delete api.readAttachedFile
          hostsAnswer = { hosts: [], wsl: null }
          resetRememberedMachineForTests()
          resetNewChatDraftsForTests()
        }
      },
    )

    await check('Schedule saves the launch on screen, to send once at the tag’s time, and starts nothing', async () => {
      seedStore()
      const door = await scheduleDoor()
      assert.equal(door.view.container.querySelector('[role="radiogroup"]'), null, 'no Chat | Scheduled switch')
      const toggle = await scheduleRow(door.view)
      assert.ok(toggle, 'the "+" offers Schedule')
      assert.equal(toggle?.getAttribute('aria-haspopup'), 'menu', 'a row that slides to its page of times')
      assert.equal(toggle?.textContent?.trim(), 'Schedule', 'the row is its word, with no line under it')
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      await scheduleOnce(door.view)
      assert.ok(
        door.view.container.querySelector('[data-schedule-tag="true"]')?.textContent?.startsWith('Once, '),
        'a new one is the prompt sent once, later, said on a tag beside the "+"',
      )
      assert.equal(sendButton(door.view)?.textContent?.trim(), 'Schedule', 'and the send says Schedule')
      const field = await door.type('Triage the new issues.')
      await door.enter(field)
      assert.equal(door.view.launches.length, 0, 'nothing is started')
      assert.equal(door.drafts.length, 1, 'one scheduled agent is made')
      const draft = door.drafts[0]!
      assert.equal(draft.prompt, 'Triage the new issues.')
      const once = (draft.schedule as { once?: number }).once
      assert.ok(typeof once === 'number' && once > Date.now(), 'once, at a time ahead')
      assert.equal(new Date(once).getMinutes(), 0, 'on the hour')
      assert.equal(draft.folderPath, '/proj')
      assert.equal(draft.hostId, null)
      assert.equal(draft.cli, 'claude-code')
      assert.equal(draft.worktree, null)
      assert.equal(door.scheduled.length, 1, 'and the host hears of it')
      door.view.unmount()
    })

    await check(
      'a schedule in a project on an SSH machine names that machine on the strip, not This device',
      async () => {
        seedStore()
        resetRememberedMachineForTests()
        // No project of its own is open on the machine yet.
        machineBrowse = () => ({
          reachable: true,
          unreachableReason: null,
          unauthorized: false,
          workspaces: [],
          gaps: [],
        })
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        const before = {
          containers: api.containersEnabled,
          list: api.sshEnvironmentsList,
        }
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => [
          { id: 'm1', label: 'dev@build-box', destination: 'dev@build-box', resolved: null, state: 'connected' },
        ]
        try {
          const door = await scheduleDoor({ folderPath: 'ssh://m1/home/dev/proj', onLaunchRemote: async () => {} })
          await settle()
          await scheduleOnce(door.view)
          await settle()
          assert.ok(door.view.container.querySelector('[data-schedule-tag="true"]'), 'scheduled')
          // The project's machine is picked, as one picked by hand would be,
          // with its folder there as that machine spells it.
          assert.equal(
            machineTrigger(door.view)?.textContent?.trim(),
            'dev@build-box',
            'the strip names the machine the project is on',
          )
          assert.equal(
            door.view.container
              .querySelector('[data-project-trigger][data-typed-folder]')
              ?.getAttribute('data-typed-folder'),
            '/home/dev/proj',
            'in its folder there',
          )
          // Saved, it is made on that machine, by its folder there: never in this desktop's store.
          const made: Array<{ connectionId: string; params: Record<string, unknown> }> = []
          // The first try's answer is lost: the retry is the same command there.
          let lost = 1
          pairedStudio.answers['schedules.create'] = (params, connectionId) => {
            made.push({ connectionId, params })
            if (lost-- > 0) throw new Error('dev@build-box didn’t respond in time.')
            return {
              schedule: {
                id: 'sa-m1',
                prompt: params.prompt,
                schedule: { cron: params.cron, timezone: params.timezone },
                folderPath: '/home/dev/proj',
                cli: params.cli,
              },
            }
          }
          const field = await door.type('Triage the new issues.')
          await door.enter(field)
          await settle()
          assert.equal(made.length, 1, 'asked once')
          await door.enter(field)
          await settle()
          assert.equal(made.length, 2, 'and again when the person tries again')
          assert.equal(
            made[1]!.params.commandId,
            made[0]!.params.commandId,
            'under the same command id, so the machine makes it once',
          )
          made.shift()
          assert.equal(door.drafts.length, 0, 'not saved in this desktop’s store')
          assert.equal(made.length, 1, 'made on the machine')
          assert.equal(made[0]!.connectionId, 'ssh:m1', 'addressed to that machine')
          assert.equal(made[0]!.params.workspaceRoot, '/home/dev/proj', 'in its folder as that machine spells it')
          assert.equal(made[0]!.params.prompt, 'Triage the new issues.')
          door.view.unmount()
        } finally {
          api.containersEnabled = before.containers
          api.sshEnvironmentsList = before.list
        }
      },
    )

    await check('an SSH machine’s schedule opened here is saved on that machine, by its route', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const localUpdates: unknown[] = []
      api.updateScheduledAgent = async (...args: unknown[]) => {
        localUpdates.push(args)
        return { ok: false, message: 'not here' }
      }
      const agent = {
        id: 'sa-box',
        prompt: 'Nightly triage.',
        schedule: { cron: '0 2 * * *', timezone: 'UTC' },
        folderPath: '/home/dev/proj',
        hostId: null,
        cli: 'claude-code',
        cliModel: null,
        permissionPreset: null,
        skills: [],
        mcpServers: [],
        worktree: null,
        ownerModuleId: null,
        createdAt: 0,
        updatedAt: 0,
        lastRun: null,
        lastFailureSeenAt: null,
        nextRunAt: null,
      }
      const updated: Array<{ connectionId: string; params: Record<string, unknown> }> = []
      pairedStudio.answers['schedules.update'] = (params, connectionId) => {
        updated.push({ connectionId, params })
        return { schedule: { ...agent, prompt: params.prompt } }
      }
      const door = await scheduleDoor({
        folderPath: null,
        editingScheduledAgent: agent,
        editingScheduledAgentRemote: {
          route: 'ssh:m1',
          connectionId: null,
          machineName: 'dev@build-box',
          pausedAll: null,
        },
      })
      await settle()
      await door.enter(await door.type('Nightly triage, and label them.'))
      await settle()
      assert.equal(localUpdates.length, 0, 'never saved on this computer')
      assert.equal(updated.length, 1)
      assert.equal(updated[0]!.connectionId, 'ssh:m1', 'addressed to that machine')
      assert.equal(updated[0]!.params.id, 'sa-box')
      door.view.unmount()
    })

    await check('Schedule is greyed for a terminal agent, and a terminal hides the model', async () => {
      seedStore()
      const door = await scheduleDoor({ initialSelection: { kind: 'general' } })
      const row = await scheduleRow(door.view)
      assert.ok(row, 'Schedule is listed for a terminal agent')
      assert.equal(row?.hasAttribute('disabled'), true, 'but cannot be picked')
      assert.ok(
        (row?.textContent ?? '').includes('Only a conversation can run on a schedule'),
        'and says why, as its hint',
      )
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      assert.ok(
        [...door.view.container.querySelectorAll('button')].some((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
        ),
        'a terminal agent has a model',
      )
      await pickKind(door.view, 'terminal')
      assert.ok(
        ![...door.view.container.querySelectorAll('button')].some((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Engine: '),
        ),
        'a plain terminal hides the model picker',
      )
      assert.equal(sendButton(door.view)?.getAttribute('aria-label'), 'Open terminal', 'and its send opens a terminal')
      // Picking Terminal while scheduled stops scheduling, rather than lying
      // about what each run would start.
      await pickKind(door.view, 'conversation')
      await scheduleOnce(door.view)
      assert.ok(door.view.container.querySelector('[data-schedule-tag="true"]'), 'scheduled')
      await pickKind(door.view, 'terminal')
      assert.equal(door.view.container.querySelector('[data-schedule-tag="true"]'), null, 'a terminal unschedules')
      door.view.unmount()
    })

    await check('/schedule at the cursor picks the schedule and switches the door to it', async () => {
      seedStore()
      const door = await scheduleDoor()
      const field = await door.type('Sweep for dead code. /schedule sundays 9pm')
      const picker = dom.window.document.querySelector('[aria-label="Schedule this agent"]')
      assert.ok(picker?.textContent?.includes('Every Sunday at 9:00 PM'), 'the words are read as they are typed')
      await door.enter(field)
      assert.equal(composerText(field), 'Sweep for dead code.', 'the /schedule words leave the prompt')
      assert.equal(door.drafts.length, 0, 'picking a schedule schedules nothing yet')
      const toggle = await scheduleRow(door.view)
      assert.ok(
        toggle?.textContent?.includes('Every Sunday at 9:00 PM'),
        'the door is on Schedule, and its row says so',
      )
      assert.ok(door.view.text().includes('Every Sunday at 9:00 PM'), 'on that schedule')
      door.view.unmount()
    })

    await check("a scheduled agent's draft keeps its kind and its schedule when it is reopened", async () => {
      seedStore()
      const { readNewChatDraft, resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      try {
        const door = await scheduleDoor({ draftKey: 'win-sched' })
        const field = await door.type('Sweep for dead code. /schedule sundays 9pm')
        await door.enter(field)
        door.view.unmount()
        const parked = readNewChatDraft('win-sched')
        assert.equal(parked?.prompt, 'Sweep for dead code.')
        assert.ok(parked?.schedule, 'the draft says it is a scheduled agent')
        assert.equal(parked?.schedule?.once, null, 'on repeats, not once')
        // The host reopens a scheduled draft in scheduled mode (WorkspaceManager.presentNewChatPanel).
        const reopened = await scheduleDoor({ draftKey: 'win-sched', initialMode: 'scheduled' })
        assert.ok(reopened.view.container.querySelector('[data-schedule-tag="true"]'), 'the schedule chip is back')
        assert.equal(sendButton(reopened.view)?.textContent?.trim(), 'Schedule', 'and so is the Schedule button')
        assert.ok(reopened.view.text().includes('Every Sunday at 9:00 PM'), 'on the schedule it was left with')
        // Turned back into a chat, the draft is a chat's again.
        await stopScheduling(reopened.view)
        assert.equal(readNewChatDraft('win-sched')?.schedule, null, 'unscheduled, the draft is a chat')
        reopened.view.unmount()
      } finally {
        resetNewChatDraftsForTests()
      }
    })

    await check('a scheduled agent opened from its card saves rather than creates', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const updates: Array<{ id: string; draft: Record<string, unknown> }> = []
      api.updateScheduledAgent = async (id: string, draft: Record<string, unknown>) => {
        updates.push({ id, draft })
        return { ok: true, agent: { ...draft, id, nextRunAt: null } }
      }
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      const door = await scheduleDoor({
        editingScheduledAgent: {
          id: 'sa-9',
          prompt: 'Refresh the forecast.',
          schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
          folderPath: '/proj',
          hostId: null,
          cli: 'claude-code',
          cliModel: null,
          permissionPreset: null,
          skills: [],
          mcpServers: [],
          worktree: { name: '' },
          ownerModuleId: null,
          createdAt: 0,
          updatedAt: 0,
          lastRun: { at: 5, ok: false, message: 'gh: authentication required' },
          lastFailureSeenAt: null,
          nextRunAt: null,
        },
      })
      const text = door.view.text()
      assert.ok(!text.includes('Chat'), 'no switch: a scheduled agent stays one')
      assert.ok(text.includes('Every Sunday at 9:00 PM'), 'it opens on its schedule')
      assert.ok(text.includes('gh: authentication required'), 'and on why its last run did not start')
      assert.equal(
        door.view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip'),
        'on',
        'with its worktree on',
      )
      const field = composerField(door.view.container)
      assert.equal(composerText(field), 'Refresh the forecast.')
      await door.enter(field)
      assert.equal(updates.length, 1)
      assert.equal(updates[0]?.id, 'sa-9')
      assert.deepEqual(updates[0]?.draft.worktree, { name: '' })
      door.view.unmount()
    })

    await check('a schedule of This PC stays there when its folder was last opened on a distribution', async () => {
      seedStore()
      resetRememberedMachineForTests()
      meshConnections = []
      hostsAnswer = {
        hosts: [
          { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
          { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
        ],
        wsl: { available: true },
      }
      const before = useWorkspaceStore.getState().appSettings
      useWorkspaceStore.setState({
        appSettings: { ...before, projectHosts: { 'c:/code/app': 'wsl:Ubuntu' as const } },
      })
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const updates: Array<Record<string, unknown>> = []
      api.updateScheduledAgent = async (id: string, draft: Record<string, unknown>) => {
        updates.push(draft)
        return { ok: true, agent: { ...draft, id, nextRunAt: null } }
      }
      try {
        const door = await scheduleDoor({
          folderPath: 'C:\\code\\app',
          onLaunchRemote: async () => {},
          editingScheduledAgent: {
            id: 'sa-9',
            prompt: 'Refresh the forecast.',
            schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
            folderPath: 'C:\\code\\app',
            hostId: null,
            cli: 'claude-code',
            cliModel: null,
            permissionPreset: null,
            skills: [],
            mcpServers: [],
            worktree: null,
            ownerModuleId: null,
            createdAt: 0,
            updatedAt: 0,
            lastRun: null,
            lastFailureSeenAt: null,
            nextRunAt: null,
          },
        })
        await settle()
        const shown = machineTrigger(door.view)?.textContent?.trim()
        await door.enter(composerField(door.view.container))
        assert.deepEqual(
          { shown, saved: updates.map((draft) => draft.hostId) },
          { shown: 'This PC (Windows)', saved: [null] },
        )
        door.view.unmount()
      } finally {
        useWorkspaceStore.setState({ appSettings: before })
        hostsAnswer = { hosts: [], wsl: null }
        resetRememberedMachineForTests()
      }
    })

    await check(
      'a scheduled agent’s editor lists its runs, each opening its chat, and Run now points there',
      async () => {
        seedStore()
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        api.markScheduledAgentFailureSeen = async () => ({ ok: true })
        api.runScheduledAgentNow = async () => ({ ok: true, run: { at: 5, ok: true, workspaceId: 'w-run-3' } })
        const opened: string[] = []
        const now = Date.now()
        const door = await scheduleDoor({
          editingScheduledAgent: {
            id: 'sa-9',
            prompt: 'Refresh the forecast.',
            schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
            folderPath: '/proj',
            hostId: null,
            cli: 'claude-code',
            cliModel: null,
            permissionPreset: null,
            skills: [],
            mcpServers: [],
            worktree: null,
            ownerModuleId: null,
            createdAt: 0,
            updatedAt: 0,
            lastRun: { at: 5, ok: true, workspaceId: 'w-run-2' },
            lastFailureSeenAt: null,
            nextRunAt: null,
          },
          scheduledRuns: [
            { workspaceId: 'w-run-2', title: 'Forecast for Sunday', startedAt: now - 5 * 60_000, activity: 'working' },
            {
              workspaceId: 'w-run-1',
              title: 'Forecast for last week',
              startedAt: now - 3 * 3_600_000,
              activity: 'idle',
            },
          ],
          onOpenScheduledRun: (workspaceId: string) => opened.push(workspaceId),
        })
        const rows = [...door.view.container.querySelectorAll<HTMLElement>('[data-scheduled-run-row]')]
        assert.deepEqual(
          rows.map((row) => row.dataset.scheduledRunRow),
          ['w-run-2', 'w-run-1'],
          'its runs, newest first',
        )
        assert.ok(door.view.text().includes('Recent runs'))
        assert.ok(rows[0]!.querySelector('[aria-label="Working"]'), 'the working run is marked as working')
        assert.equal(rows[1]!.querySelector('[aria-label="Working"]'), null)
        assert.match(rows[1]!.textContent ?? '', /3h ago/u)
        await act(async () => {
          rows[1]!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        assert.deepEqual(opened, ['w-run-1'], 'a run opens its chat')

        useToastStore.setState({ toasts: [] })
        const runNow = door.view.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Run now')
        assert.ok(runNow)
        await act(async () => {
          runNow!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
        const started = useToastStore.getState().toasts.find((toast) => toast.title === 'Started')
        assert.match(String(started?.description ?? ''), /Recent runs/u, 'the toast points at the run')
        door.view.unmount()
      },
    )

    await check('Run now says so when the last run is still working', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      api.runScheduledAgentNow = async () => ({ ok: false, message: 'Its last run is still working.' })
      const door = await scheduleDoor({
        editingScheduledAgent: {
          id: 'sa-9',
          prompt: 'Refresh the forecast.',
          schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
          folderPath: '/proj',
          hostId: null,
          cli: 'claude-code',
          cliModel: null,
          permissionPreset: null,
          skills: [],
          mcpServers: [],
          worktree: null,
          ownerModuleId: null,
          createdAt: 0,
          updatedAt: 0,
          lastRun: null,
          lastFailureSeenAt: null,
          nextRunAt: null,
        },
        onOpenScheduledRun: () => {},
      })
      assert.equal(door.view.container.querySelector('[data-scheduled-run-row]'), null, 'no runs, no list')
      useToastStore.setState({ toasts: [] })
      const runNow = door.view.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Run now')
      await act(async () => {
        runNow!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      const refused = useToastStore.getState().toasts.find((toast) => toast.title === 'Did not run')
      assert.equal(refused?.description, 'Its last run is still working.')
      door.view.unmount()
    })

    await check('a paused schedule whose last run failed says both in one warning area above the box', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      const door = await scheduleDoor({
        editingScheduledAgent: {
          id: 'sa-10',
          prompt: 'Refresh the forecast.',
          schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
          folderPath: '/proj',
          hostId: null,
          cli: 'claude-code',
          cliModel: null,
          permissionPreset: null,
          skills: [],
          mcpServers: [],
          worktree: null,
          ownerModuleId: null,
          createdAt: 0,
          updatedAt: 0,
          lastRun: { ok: false, at: Date.now() - 120_000, message: 'The folder is gone.' },
          lastFailureSeenAt: null,
          nextRunAt: null,
          pausedAt: Date.now() - 60_000,
        },
      })
      const container = door.view.container
      assert.equal(container.querySelectorAll('[data-composer-tray]').length, 1, 'one tray behind the box')
      assert.equal(container.querySelectorAll('[data-tray-warning-area]').length, 1)
      assert.equal(container.querySelectorAll('[data-tray-tone]').length, 1, 'one warning row shows')
      assert.equal(container.querySelector('[data-tray-tone]')?.getAttribute('data-tray-tone'), 'error')
      assert.match(container.querySelector('[data-tray-warning-area]')?.textContent ?? '', /The folder is gone\./u)
      const toggle = container.querySelector<HTMLElement>('[data-tray-warning-switcher]')
      assert.match(toggle?.textContent ?? '', /1\/2/u)
      await act(async () => {
        toggle!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const options = Array.from(container.querySelectorAll('[data-tray-warning-option]'))
      assert.deepEqual(
        options.map((option) => option.getAttribute('data-tray-warning-option')),
        ['warn'],
        'the list holds the other warning, not the error already shown above it',
      )
      door.view.unmount()
    })

    await check('a paused scheduled agent’s editor says so, and its Pause button resumes it', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      const resumed: string[] = []
      const paused: string[] = []
      const agent = {
        id: 'sa-9',
        prompt: 'Refresh the forecast.',
        schedule: { cron: '0 21 * * 0', timezone: 'UTC' },
        folderPath: '/proj',
        hostId: null,
        cli: 'claude-code',
        cliModel: null,
        permissionPreset: null,
        skills: [],
        mcpServers: [],
        worktree: null,
        ownerModuleId: null,
        createdAt: 0,
        updatedAt: 0,
        lastRun: null,
        lastFailureSeenAt: null,
        nextRunAt: null,
      }
      api.resumeScheduledAgent = async (id: string) => {
        resumed.push(id)
        return { ok: true, agent: { ...agent, nextRunAt: Date.now() + 3_600_000 } }
      }
      api.pauseScheduledAgent = async (id: string) => {
        paused.push(id)
        return { ok: true, agent: { ...agent, pausedAt: Date.now() } }
      }
      const door = await scheduleDoor({ editingScheduledAgent: { ...agent, pausedAt: Date.now() - 60_000 } })
      const tray = door.view.container.querySelector('[data-schedule-paused-tray]')
      assert.match(tray?.textContent ?? '', /^Paused since .*Run now still works\.$/u)
      const toggle = door.view.container.querySelector<HTMLElement>('[data-schedule-editor-pause]')
      assert.equal(toggle?.textContent, 'Resume')
      await act(async () => {
        toggle!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      assert.deepEqual(resumed, ['sa-9'])
      door.view.unmount()

      // Running on its schedule, there is no tray, and the button pauses.
      const running = await scheduleDoor({ editingScheduledAgent: agent })
      assert.equal(running.view.container.querySelector('[data-schedule-paused-tray]'), null)
      const pause = running.view.container.querySelector<HTMLElement>('[data-schedule-editor-pause]')
      assert.equal(pause?.textContent, 'Pause')
      await act(async () => {
        pause!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      assert.deepEqual(paused, ['sa-9'])
      running.view.unmount()
    })

    // ── Extension mode ──────────────────────────────────────────────────────
    // "Build your own extension" is this door with the builder skill attached,
    // a required name chip where the worktree chip sits, and ideas that fill
    // the box rather than start anything.

    const EXTENSIONS_HOME = '/Users/dev/Documents/BuildDog/Extensions'
    const extensionDoor = async (targets: Record<string, string> = {}, picks: Array<string | null> = []) => {
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const asked: Array<Record<string, unknown>> = []
      const opened: unknown[] = []
      api.extensionScaffoldHome = async () => EXTENSIONS_HOME
      api.openDir = async (options?: unknown) => {
        opened.push(options)
        return picks.shift() ?? null
      }
      api.extensionScaffoldTarget = async (input: { folder?: string; id: string }) => {
        asked.push(input)
        return { state: targets[input.id] ?? 'free', folder: input.folder ?? `${EXTENSIONS_HOME}/${input.id}` }
      }
      const view = await render({
        initialSelection: { kind: 'conversation' },
        initialMode: 'extension',
        folderPath: '/proj',
        projectOptions: [],
        onSelectProject: () => {},
        onBrowseProject: () => {},
      })
      const setValue = async (field: HTMLInputElement | HTMLElement, text: string) => {
        await act(async () => {
          if (!(field instanceof dom.window.HTMLInputElement)) return typeIntoComposer(field, text)
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(field, text)
          field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        })
      }
      const nameField = () => view.container.querySelector('[aria-label="Extension name"]') as HTMLInputElement | null
      const settle = async () => {
        await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 200)))
      }
      const enter = async () => {
        const field = composerField(view.container)
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          )
        })
        await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      }
      const folderChip = () => view.container.querySelector('[data-extension-folder]')
      return { view, asked, opened, setValue, nameField, folderChip, settle, enter }
    }

    await check('extension mode: an Extension tag, a name chip, and ideas that fill the box', async () => {
      seedStore()
      const door = await extensionDoor()
      const text = door.view.text()
      assert.ok(text.includes('What should your extension do?'))
      assert.ok(
        door.view.container.querySelector('[aria-label="Start a plain chat instead"]'),
        'the Extension tag says the mode',
      )
      assert.ok(!text.includes('extension-builder'), 'no skill is attached: Studio’s extension tools teach the agent')
      assert.ok(!text.includes('Scheduled agent'), 'no Chat / Scheduled switch')
      assert.equal(
        door.view.container.querySelector('[data-extension-name-chip]')?.getAttribute('data-extension-name-chip'),
        'empty',
      )
      assert.equal(door.view.container.querySelector('[data-worktree-chip]'), null, 'no worktree chip')
      // Where it goes is the extensions home, not the project the door was on.
      assert.equal(door.folderChip()?.getAttribute('data-extension-folder'), 'home')
      assert.equal(door.view.container.querySelector('[data-project-trigger]'), null, 'no project picker')
      assert.ok(text.includes(`Show all ${EXTENSION_IDEAS.length}`))

      const idea = door.view.find((el) => el.tagName === 'BUTTON' && (el.textContent ?? '').includes('PR review badge'))
      assert.ok(idea, 'the first idea is offered')
      await act(async () => {
        idea!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const field = composerField(door.view.container)
      assert.match(composerText(field), /^A top-bar badge counting the pull requests/, 'the idea is now the prompt')
      assert.equal(door.view.launches.length, 0, 'an idea starts nothing')

      await door.enter()
      assert.equal(door.view.launches.length, 0, 'nor does ⏎ without a name')

      await door.setValue(door.nameField()!, 'PR Radar')
      assert.equal(door.nameField()!.value, 'pr-radar', 'the name is kept to the id rule as it is typed')
      await door.settle()
      assert.deepEqual(door.asked.at(-1), { id: 'pr-radar' })
      assert.ok(
        door.folderChip()?.querySelector('button')?.getAttribute('aria-label')?.includes(`${EXTENSIONS_HOME}/pr-radar`),
        'the strip names the new folder',
      )
      await door.enter()
      assert.equal(door.view.launches.length, 1)
      const launch = door.view.launches[0]!
      assert.deepEqual(launch.extension, { id: 'pr-radar' })
      assert.equal(launch.kind, 'conversation')
      assert.match(String(launch.prompt), /^A top-bar badge counting the pull requests/)
      assert.deepEqual(launch.skills ?? [], [], 'the chat carries no skill')
      door.view.unmount()
    })

    await check('extension mode: a name taken by something else is said, and holds ⏎', async () => {
      seedStore()
      const door = await extensionDoor({ notes: 'taken', 'focus-timer': 'extension', 'weather-deck': 'installed' })
      await door.setValue(composerField(door.view.container), 'A notes panel.')
      await door.setValue(door.nameField()!, 'notes')
      await door.settle()
      assert.ok(door.view.text().includes('already has a notes folder'))
      assert.equal(
        door.view.container.querySelector('[data-extension-name-chip]')?.getAttribute('data-extension-name-chip'),
        'invalid',
      )
      await door.enter()
      assert.equal(door.view.launches.length, 0)

      // A name an installed extension holds: its dev install would replace it.
      await door.setValue(door.nameField()!, 'weather-deck')
      await door.settle()
      assert.ok(door.view.text().includes('weather-deck is already installed'))
      await door.enter()
      assert.equal(door.view.launches.length, 0)

      // An extension already there is carried on: no error, and ⏎ starts.
      await door.setValue(door.nameField()!, 'focus-timer')
      await door.settle()
      assert.ok(!door.view.text().includes('already has'))
      assert.ok(door.view.text().includes('focus-timer already exists on this machine'), 'carrying on is said')
      await door.enter()
      assert.deepEqual(door.view.launches[0]?.extension, { id: 'focus-timer' })
      door.view.unmount()
    })

    await check('extension mode: a folder picked is the extension’s own, and names it', async () => {
      seedStore()
      const door = await extensionDoor({}, ['/Users/dev/code/Weekly Summary'])
      await door.setValue(composerField(door.view.container), 'A weekly summary of my work.')
      await door.setValue(door.nameField()!, 'something-else')
      await act(async () => {
        door
          .folderChip()!
          .querySelector('button')!
          .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      await door.settle()
      assert.deepEqual(door.opened, [{ defaultPath: EXTENSIONS_HOME }], 'the dialog opens on the extensions home')
      assert.equal(door.folderChip()?.getAttribute('data-extension-folder'), 'picked')
      assert.equal(door.nameField()!.value, 'weekly-summary', 'the name is the folder’s')
      assert.equal(door.nameField()!.readOnly, true, 'and is not typed over')
      assert.deepEqual(door.asked.at(-1), { id: 'weekly-summary', folder: '/Users/dev/code/Weekly Summary' })
      await door.enter()
      assert.deepEqual(door.view.launches[0]?.extension, {
        id: 'weekly-summary',
        folder: '/Users/dev/code/Weekly Summary',
      })
      // The × goes back to a new folder, under the name that was typed.
      const reset = door.view.container.querySelector('[aria-label="Make it in a new folder instead"]')
      await act(async () => {
        reset!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      assert.equal(door.folderChip()?.getAttribute('data-extension-folder'), 'home')
      assert.equal(door.nameField()!.value, 'something-else')
      assert.equal(door.nameField()!.readOnly, false)
      door.view.unmount()
    })

    await check('removing the Extension tag leaves extension mode for a plain New chat', async () => {
      seedStore()
      const door = await extensionDoor()
      const remove = door.view.container.querySelector('[aria-label="Start a plain chat instead"]')
      assert.ok(remove, 'the Extension tag can be removed')
      await act(async () => {
        remove!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      const text = door.view.text()
      assert.ok(!text.includes('What should your extension do?'))
      assert.equal(door.view.container.querySelector('[data-extension-name-chip]'), null)
      door.view.unmount()
    })

    // `/` opens the skill picker wherever a token starts — the draft's start, a
    // later line, after a space — and never inside a word, a path or a URL. A
    // chat takes the pick as a chip, the "+" menu's, and loses only the token.
    await check('a chat: / after text opens the skill picker, and a pick becomes a chip', async () => {
      seedStore()
      // A chat's picker lists the workspace-wide inventory, as its "+" does.
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const listed = api.workspaceSkillsList
      api.workspaceSkillsList = async () => ({
        ok: true,
        skills: [{ id: 'changelog', name: 'changelog', source: 'builtin', harnesses: [], installState: 'installed' }],
      })
      try {
        const view = await render({ initialSelection: { kind: 'conversation' } })
        const field = composerField(view.container)
        for (const draft of ['/', 'A paragraph of context.\n/', 'some text /', 'some text /change']) {
          await act(async () => typeIntoComposer(field, draft))
          await settlePicker()
          assert.ok(skillRow('changelog'), `the picker opens for ${JSON.stringify(draft)}`)
        }
        for (const draft of ['and/or', 'see src/foo', 'see https://example.com/', 'a/b']) {
          await act(async () => typeIntoComposer(field, draft))
          await settlePicker()
          assert.equal(skillRow('changelog'), undefined, `no picker for ${JSON.stringify(draft)}`)
        }

        await act(async () => typeIntoComposer(field, 'some text /'))
        await settlePicker()
        await act(async () => {
          field.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          )
        })
        await settlePicker()
        assert.equal(skillRow('changelog'), undefined, 'Esc closes it')
        assert.equal(view.closed(), 0, 'and leaves the panel open')

        await act(async () => typeIntoComposer(field, 'Fix the flaky test.\n/change'))
        await settlePicker()
        await act(async () => {
          skillRow('changelog')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        })
        await settlePicker()
        assert.equal(composerText(field), 'Fix the flaky test.\n', 'the pick takes the token and nothing else')
        assert.ok(
          view.find((el) => el.getAttribute('aria-label') === 'Remove skill changelog'),
          'and attaches the skill as a chip',
        )
        view.unmount()
      } finally {
        api.workspaceSkillsList = listed
      }
    })

    await check('a terminal agent: / opens no picker here, its CLI has its own once it starts', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'general' } })
      const field = composerField(view.container)
      await act(async () => {
        typeIntoComposer(field, 'first line\n/back')
      })
      await settlePicker()
      assert.equal(skillRow('changelog'), undefined, 'no skill picker opens for a terminal launch')
      assert.equal(composerText(field), 'first line\n/back', 'the draft is left as typed')
      view.unmount()
    })

    if (failures > 0) {
      console.error(`NewAgentPanel.test.tsx: ${failures} failing check(s)`)
      process.exit(1)
    }
    console.log('NewAgentPanel.test.tsx: ok')
  }

  const suiteRun = main()

  await suiteRun
})
