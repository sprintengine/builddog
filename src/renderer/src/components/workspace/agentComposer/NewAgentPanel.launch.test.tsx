import assert from 'node:assert/strict'
import { environmentsForTest } from '../../../hooks/environments.double'

import { JSDOM } from 'jsdom'
import { composerField, typeIntoComposer } from '../../../../../../tests/composer-field'
import { test, vi } from 'vitest'
import { adoptExtensionsDouble } from '../../../studio/extensions.double'

// What the window's Studio is extended with: answered from this test's own stand-in for the window.
vi.mock('../../../studio/extensions', () => import('../../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)
vi.mock('../../../studio/agentSkills', () => import('../../../studio/agentSkills.double'))

test('NewAgentPanel launch paths', async () => {
  // Every kind New chat could start before the "+" menu replaced the ⋯ menu
  // and the Chat | Scheduled agent switch is still startable from it: a
  // conversation, a terminal agent, a plain terminal, a scheduled agent, and
  // a scheduled agent opened again to edit. The harness is the panel test's.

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
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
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
    const { forgetPlaceAnswer } = await import('./ContainerMenu')
    const { resetEnvironmentsForTests } = await import('../../../hooks/useEnvironments')
    const resetRememberedMachineForTests = () => {
      resetMachine()
      resetEnvironmentsForTests()
    }
    const { useWorkspaceStore } = await import('../../../store/workspaceStore')
    const { __resetCliPermissionPresetsForTest } = await import('../../ui/cliPermissionPresets')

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

    const seedStore = (options: { plugins?: unknown[] } = {}): void => {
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
    }

    const render = async (props: Record<string, unknown> = {}): Promise<Harness> => {
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      const launches: Array<Record<string, unknown>> = []
      let closes = 0
      await act(async () => {
        root.render(
          React.createElement(NewAgentPanel, {
            workspaceId: 'ws-1',
            initialSelection: { kind: 'general' },
            permissionPreset: 'none',
            onLaunch: (launch: Record<string, unknown>) => launches.push(launch),
            onClose: () => {
              closes += 1
            },
            ...props,
          } as never),
        )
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
    const pickKind = async (view: Harness, kind: 'conversation' | 'general' | 'terminal'): Promise<void> => {
      const menu = await openOptions(view)
      const tile = menu?.querySelector<HTMLElement>(`[data-start-as="${kind}"]`)
      assert.ok(tile, `the "+" offers ${kind}`)
      await act(async () => {
        tile!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }

    const settle = async (): Promise<void> => {
      await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 0)))
    }
    const click = async (el: Element): Promise<void> => {
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }
    // Compared, not handed to assert.equal: a failing message would print the
    // whole jsdom element.
    const focused = (el: Element | null): boolean => el !== null && dom.window.document.activeElement === el
    const sendOf = (view: Harness): HTMLElement | undefined =>
      [...view.container.querySelectorAll<HTMLElement>('[data-new-chat-composer] button')].pop()
    const typePrompt = async (view: Harness, text: string): Promise<void> => {
      const field = composerField(view.container)
      await act(async () => {
        typeIntoComposer(field, text)
      })
    }

    // Another machine's folder is typed on that machine's page of the machine
    // chip, or in the project chip's menu while the machine is picked: the
    // field takes a full path there, and Enter picks it.
    const enterFolder = async (folder: string): Promise<void> => {
      const field = [
        ...dom.window.document.querySelectorAll<HTMLInputElement>(
          '[data-sliding-menu-page][data-active="true"] [data-machine-folder-field="true"]',
        ),
      ].pop()
      assert.ok(field, 'a field takes a folder on the machine')
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(field, folder)
        field!.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
      await act(async () => {
        field!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })
      // The machine is asked of the folder once it is picked.
      await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 500)))
      await settle()
    }
    const pickMachineFolder = async (view: Harness, route: string, folder: string): Promise<void> => {
      await click(view.container.querySelector('[data-machine-trigger="true"]')!)
      await click(dom.window.document.querySelector(`[data-machine-route="${route}"]`)!)
      await settle()
      await settle()
      await enterFolder(folder)
    }
    const typeFolderOnChip = async (view: Harness, folder: string): Promise<void> => {
      await click(view.container.querySelector('[data-project-trigger="true"]')!)
      await settle()
      await enterFolder(folder)
    }
    const typedFolderOf = (view: Harness): string | null =>
      view.container.querySelector('[data-project-trigger][data-typed-folder]')?.getAttribute('data-typed-folder') ??
      null

    await check('each kind the "+" offers starts that kind', async () => {
      for (const kind of ['conversation', 'general', 'terminal'] as const) {
        seedStore()
        const view = await render({ initialSelection: { kind: 'conversation' } })
        if (kind !== 'conversation') await pickKind(view, kind)
        if (kind !== 'terminal') await typePrompt(view, 'Fix the flaky test.')
        await click(sendOf(view)!)
        assert.equal(view.launches.length, 1, `${kind}: one launch`)
        assert.equal(view.launches[0]?.kind, kind, `${kind}: the launch is the kind picked`)
        view.unmount()
      }
    })

    // The scheduled agent's editor: its schedule is a tag with no ×, the tag
    // opens the picker, the send says Save, and a changed schedule is saved.
    const EDITING = {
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
    // What the door starts on another machine: its one launch there, by route.
    const remoteLaunches: Array<Record<string, unknown>> = []
    const scheduleProps = (extra: Record<string, unknown> = {}) => ({
      initialSelection: { kind: 'conversation' },
      folderPath: '/proj',
      projectOptions: [],
      onSelectProject: () => {},
      onBrowseProject: () => {},
      onLaunchRemote: async (launch: Record<string, unknown>) => {
        remoteLaunches.push(launch)
      },
      ...extra,
    })

    await check('a scheduled agent being edited says Save, and its schedule can be changed and saved', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const updates: Array<{ id: string; draft: Record<string, unknown> }> = []
      api.updateScheduledAgent = async (id: string, draft: Record<string, unknown>) => {
        updates.push({ id, draft })
        return { ok: true, agent: { ...draft, id, nextRunAt: null } }
      }
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      const view = await render(scheduleProps({ editingScheduledAgent: EDITING }))
      const send = sendOf(view)
      assert.equal(send?.textContent?.trim(), 'Save', 'the send says Save while editing')
      assert.equal(view.container.querySelector('[aria-label="Stop scheduling"]'), null, 'no × on the schedule tag')
      const tag = view.container.querySelector<HTMLElement>('[data-schedule-tag="true"]')
      assert.ok(tag?.textContent?.includes('Every Sunday at 9:00 PM'), 'the tag says the schedule')
      await click(tag!)
      const editor = dom.window.document.querySelector('[role="dialog"][aria-label="Schedule"]')
      assert.ok(editor, 'the tag opens the schedule editor')
      const monday = editor!.querySelector<HTMLElement>('[aria-label="Monday"]')
      assert.ok(monday, 'the editor offers the days of the week')
      await click(monday!)
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      await click(sendOf(view)!)
      await settle()
      assert.equal(updates.length, 1, 'Save saves')
      assert.equal(updates[0]?.id, 'sa-9')
      const cron = (updates[0]?.draft.schedule as { cron: string }).cron
      assert.notEqual(cron, '0 21 * * 0', 'with the schedule as changed')
      assert.match(cron, /\b0,1\b|\b1,0\b/u, 'Sunday and Monday')
      assert.equal(view.launches.length, 0, 'and starts nothing')
      view.unmount()
    })

    await check('a new scheduled agent is made from the "+" and its tag, and the send says Schedule', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const drafts: Array<Record<string, unknown>> = []
      api.createScheduledAgent = async (draft: Record<string, unknown>) => {
        drafts.push(draft)
        return { ok: true, agent: { ...draft, id: 'sa-1', nextRunAt: null } }
      }
      const view = await render(scheduleProps())
      const menu = await openOptions(view)
      await click(menu!.querySelector('[data-composer-schedule="true"]')!)
      // The row slides to its page; Custom… sets the next whole hour, once.
      await click(menu!.querySelector('[data-schedule-custom="true"]')!)
      await click(menu!.querySelector('[data-schedule-commit="true"]')!)
      assert.equal(sendOf(view)?.textContent?.trim(), 'Schedule')
      await typePrompt(view, 'Triage the new issues.')
      await click(sendOf(view)!)
      await settle()
      assert.equal(drafts.length, 1, 'a scheduled agent is made')
      assert.equal(view.launches.length, 0, 'and nothing starts now')
      view.unmount()
    })

    await check('a schedule names the draft that it was saved from, whatever New chat holds by then', async () => {
      seedStore()
      const drafts = await import('./newChatDraft')
      drafts.resetNewChatDraftsForTests()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      let answer = (): void => undefined
      api.createScheduledAgent = (draft: Record<string, unknown>) =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, agent: { ...draft, id: 'sa-1', nextRunAt: null } })
        })
      const words = () => drafts.listNewChatDrafts().map((entry) => entry.draft.prompt)
      const props = scheduleProps({
        draftKey: 'window-a',
        onScheduled: (_agent: unknown, sent: Parameters<typeof drafts.clearSentNewChatDraft>[0]) =>
          drafts.clearSentNewChatDraft(sent),
      })
      const saveOne = async () => {
        const view = await render(props)
        const menu = await openOptions(view)
        await click(menu!.querySelector('[data-composer-schedule="true"]')!)
        await click(menu!.querySelector('[data-schedule-custom="true"]')!)
        await click(menu!.querySelector('[data-schedule-commit="true"]')!)
        await typePrompt(view, 'Triage the new issues.')
        await click(sendOf(view)!)
        return view
      }
      // New chat pressed while the machine answers: the draft begun since is not the one that goes.
      const first = await saveOne()
      first.unmount()
      drafts.startAnotherNewChatDraft('window-a')
      drafts.writeNewChatDraft('window-a', { prompt: 'Write the release notes' })
      await act(async () => answer())
      assert.deepEqual(words(), ['Write the release notes'])
      // Typed on in the same box: the words stay.
      drafts.resetNewChatDraftsForTests()
      const second = await saveOne()
      await typePrompt(second, 'Triage the new issues. And the old ones.')
      await act(async () => answer())
      assert.deepEqual(words(), ['Triage the new issues. And the old ones.'])
      second.unmount()
      // Left as it was sent: it goes.
      drafts.resetNewChatDraftsForTests()
      const third = await saveOne()
      await act(async () => answer())
      assert.deepEqual(words(), [])
      third.unmount()
    })

    await check('picking /schedule keeps the paragraphs around it', async () => {
      seedStore()
      const { EditorView } = await import('@codemirror/view')
      const { composerText } = await import('../../../../../../tests/composer-field')
      // jsdom has neither: the menu keeps its row in view by them.
      vi.stubGlobal('CSS', { escape: (value: string) => value })
      dom.window.HTMLElement.prototype.scrollIntoView = () => undefined
      const view = await render(scheduleProps())
      await typePrompt(view, 'Read the inbox.\n\n/sched\n\nThen write it up.')
      const field = composerField(view.container)
      const editor = EditorView.findFromDOM(field)!
      await act(async () => editor.dispatch({ selection: { anchor: 'Read the inbox.\n\n/sched'.length } }))
      const row = [...dom.window.document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
        option.textContent?.includes('schedule'),
      )
      assert.ok(row, 'the slash menu lists it')
      await click(row!)
      assert.equal(composerText(composerField(view.container)), 'Read the inbox.\n\nThen write it up. /schedule ')
      view.unmount()
      vi.unstubAllGlobals()
    })

    await check('a schedule keeps the layout that New chat stands on, for each run to open with', async () => {
      seedStore()
      useWorkspaceStore.getState().setLastLayoutTemplate('files-left')
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const drafts: Array<Record<string, unknown>> = []
      api.createScheduledAgent = async (draft: Record<string, unknown>) => {
        drafts.push(draft)
        return { ok: true, agent: { ...draft, id: 'sa-1', nextRunAt: null } }
      }
      const view = await render(scheduleProps({ offersLayoutTemplates: true }))
      const menu = await openOptions(view)
      await click(menu!.querySelector('[data-composer-schedule="true"]')!)
      await click(menu!.querySelector('[data-schedule-custom="true"]')!)
      await click(menu!.querySelector('[data-schedule-commit="true"]')!)
      assert.equal(
        view.container.querySelector('[data-layout-template-trigger]')?.getAttribute('data-layout-template-trigger'),
        'files-left',
        'a schedule shows the layout on the strip, as a chat does',
      )
      await typePrompt(view, 'Triage the new issues.')
      await click(sendOf(view)!)
      await settle()
      assert.equal(drafts.length, 1)
      const kept = drafts[0]?.layoutTemplate as { id: string; layout: { type: string } }
      assert.equal(kept.id, 'files-left')
      assert.equal(kept.layout.type, 'row', 'with the layout itself, so any desktop can lay a run out on it')
      view.unmount()
      useWorkspaceStore.getState().setLastLayoutTemplate('conversation-only')
    })

    await check("a schedule's editor shows and sets that schedule's own layout, not New chat's", async () => {
      seedStore()
      useWorkspaceStore.getState().setLastLayoutTemplate('files-terminal')
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const updates: Array<Record<string, unknown>> = []
      api.updateScheduledAgent = async (id: string, draft: Record<string, unknown>) => {
        updates.push(draft)
        return { ok: true, agent: { ...EDITING, ...draft, id, nextRunAt: null } }
      }
      api.markScheduledAgentFailureSeen = async () => ({ ok: true })
      const layout = {
        type: 'row',
        children: [
          { type: 'tabset', tools: ['files'] },
          { type: 'tabset', chats: true, tools: [] },
        ],
      }
      const editing = { ...EDITING, layoutTemplate: { id: 'files-left', layout } }
      const view = await render(scheduleProps({ editingScheduledAgent: editing, offersLayoutTemplates: true }))
      const glyph = () => view.container.querySelector<HTMLElement>('[data-layout-template-trigger]')
      assert.equal(glyph()?.getAttribute('data-layout-template-trigger'), 'files-left', "the schedule's own")
      await click(sendOf(view)!)
      await settle()
      assert.equal('layoutTemplate' in updates[0]!, false, 'a save that leaves it alone keeps the one there')
      view.unmount()

      const again = await render(scheduleProps({ editingScheduledAgent: editing, offersLayoutTemplates: true }))
      await click(again.container.querySelector<HTMLElement>('[data-layout-template-trigger]')!)
      await click(dom.window.document.querySelector('[data-layout-template-option="conversation-only"]')!)
      assert.equal(again.container.querySelector('[data-layout-template-trigger]'), null)
      assert.equal(
        useWorkspaceStore.getState().appSettings.lastLayoutTemplateId,
        'files-terminal',
        "New chat's pick stays as it was",
      )
      await click(sendOf(again)!)
      await settle()
      assert.equal(updates[1]?.layoutTemplate, null, 'Conversation only takes it off')
      again.unmount()
      useWorkspaceStore.getState().setLastLayoutTemplate('conversation-only')
    })

    await check('the tab strip\'s "+" (a fixed project) starts in that project', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' }, folderPath: '/proj' })
      assert.ok(view.container.querySelector('[data-composer-strip] [data-project-line="true"]'), 'the project line')
      await typePrompt(view, 'Fix the flaky test.')
      await click(sendOf(view)!)
      assert.equal(view.launches.length, 1)
      assert.equal(view.launches[0]?.hostId, undefined, 'a fixed project names no machine')
      view.unmount()
    })

    await check('turning Schedule on keeps a picked SSH machine, whose own scheduler runs it', async () => {
      seedStore()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const drafts: Array<Record<string, unknown>> = []
      api.createScheduledAgent = async (draft: Record<string, unknown>) => {
        drafts.push(draft)
        return { ok: true, agent: { ...draft, id: 'sa-2', nextRunAt: null } }
      }
      api.containersEnabled = true
      api.sshEnvironmentsList = async () => [
        {
          id: 'ssh-1',
          label: 'build-box',
          destination: 'dev@build-box',
          resolved: { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null },
          environmentId: null,
          settings: {},
          addedAt: 0,
          state: 'connected',
          stateText: 'Connected',
          working: false,
          action: null,
          server: null,
          notes: [],
        },
      ]
      try {
        const view = await render(scheduleProps())
        await settle()
        await pickMachineFolder(view, 'ssh:ssh-1', '/home/dev/app')
        assert.equal(typedFolderOf(view), '/home/dev/app', 'the SSH machine is picked, with its folder')
        const menu = await openOptions(view)
        await click(menu!.querySelector('[data-composer-schedule="true"]')!)
        // The row slides to its page; Custom… sets the next whole hour, once.
        await click(menu!.querySelector('[data-schedule-custom="true"]')!)
        await click(menu!.querySelector('[data-schedule-commit="true"]')!)
        assert.ok(view.container.querySelector('[data-schedule-tag="true"]') !== null, 'scheduled')
        // A machine's own scheduler runs a schedule made there: the strip and
        // the saved agent both name that machine and its folder.
        assert.equal(typedFolderOf(view), '/home/dev/app', 'the SSH folder stays while scheduled')
        const made: Array<{ connectionId: string; params: Record<string, unknown> }> = []
        pairedStudio.answers['schedules.create'] = (params, connectionId) => {
          made.push({ connectionId, params })
          return {
            schedule: {
              id: 'sa-ssh',
              prompt: params.prompt,
              schedule: { cron: params.cron, timezone: params.timezone },
              folderPath: params.workspaceRoot,
              cli: params.cli,
            },
          }
        }
        await typePrompt(view, 'Triage the new issues.')
        await click(sendOf(view)!)
        await settle()
        assert.equal(drafts.length, 0, 'not saved in this desktop’s store')
        assert.equal(made[0]?.connectionId, 'ssh:ssh-1', 'made on the machine picked')
        assert.equal(made[0]?.params.workspaceRoot, '/home/dev/app', 'in the folder typed for it')
        delete pairedStudio.answers['schedules.create']
        view.unmount()

        // Edited there, a folder typed for it moves its runs to that folder.
        const agent = {
          id: 'sa-ssh',
          prompt: 'Triage the new issues.',
          schedule: { cron: '0 2 * * *', timezone: 'UTC' },
          folderPath: '/home/dev/app',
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
        const changed: Array<Record<string, unknown>> = []
        pairedStudio.answers['schedules.update'] = (params) => {
          changed.push(params)
          return { schedule: agent }
        }
        const edit = await render({
          ...scheduleProps(),
          folderPath: null,
          editingScheduledAgent: agent,
          editingScheduledAgentRemote: {
            route: 'ssh:ssh-1',
            connectionId: null,
            machineName: 'build-box',
            pausedAll: null,
          },
        })
        await settle()
        await settle()
        await typeFolderOnChip(edit, '/home/dev/other')
        await click(sendOf(edit)!)
        await settle()
        assert.equal(changed[0]?.workspaceRoot, '/home/dev/other', 'saved in the folder typed')
        delete pairedStudio.answers['schedules.update']
        edit.unmount()
      } finally {
        delete api.containersEnabled
        delete api.sshEnvironmentsList
        resetRememberedMachineForTests()
      }
    })

    await check(
      'an SSH machine picked before is dropped for an extension, which is made on this computer',
      async () => {
        seedStore()
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => [
          {
            id: 'ssh-1',
            label: 'build-box',
            destination: 'dev@build-box',
            resolved: { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null },
            environmentId: null,
            settings: {},
            addedAt: 0,
            state: 'connected',
            stateText: 'Connected',
            working: false,
            action: null,
            server: null,
            notes: [],
          },
        ]
        api.extensionScaffoldTarget = async (input: { parentDir: string; id: string }) => ({
          state: 'free',
          folder: `${input.parentDir}/${input.id}`,
        })
        try {
          // Picked in a chat door, and so remembered for the next one.
          const chat = await render(scheduleProps())
          await settle()
          await pickMachineFolder(chat, 'ssh:ssh-1', '/home/dev/app')
          assert.equal(typedFolderOf(chat), '/home/dev/app', 'picked')
          chat.unmount()

          const view = await render(scheduleProps({ initialMode: 'extension' }))
          await settle()
          assert.equal(typedFolderOf(view), null, 'no SSH folder for an extension')
          const trigger = view.container.querySelector('[data-machine-trigger="true"]')
          if (trigger) await click(trigger)
          assert.equal(
            dom.window.document.querySelector('[data-machine-route="ssh:ssh-1"]'),
            null,
            'nor an SSH machine to pick',
          )
          const name = view.container.querySelector('[aria-label="Extension name"]') as HTMLInputElement
          await act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(name, 'pr-radar')
            name.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
          })
          await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 200)))
          await typePrompt(view, 'A badge counting open pull requests.')
          await click(sendOf(view)!)
          await settle()
          assert.equal(view.launches.length, 1)
          assert.deepEqual(view.launches[0]?.extension, { id: 'pr-radar' }, 'the extension is made here')
          assert.equal(remoteLaunches.length, 0, 'not a chat on the SSH machine')
          view.unmount()
        } finally {
          delete api.containersEnabled
          delete api.sshEnvironmentsList
          delete api.extensionScaffoldTarget
          resetRememberedMachineForTests()
        }
      },
    )

    // The static New chat box the window booted with (public/boot-composer.js):
    // the panel's field takes over its words, and an Enter pressed in it
    // before the panel existed starts the chat with exactly those words.
    const standBootBox = (text: string, enterPending: boolean): HTMLElement => {
      const doc = dom.window.document
      const host = doc.createElement('div')
      host.setAttribute('data-static-composer', '')
      const input = doc.createElement('textarea')
      input.setAttribute('data-static-composer-input', '')
      host.appendChild(input)
      doc.body.appendChild(host)
      input.value = text
      input.setSelectionRange(text.length, text.length)
      input.focus()
      ;(dom.window as unknown as Record<string, unknown>).builddogBootComposer = {
        version: 1,
        storageKey: 'builddog-boot-composer',
        lookSignature: () => '',
        buildId: () => '',
        windowId: 'primary',
        live: { host, input, enterPending },
        seed: 7,
      }
      return host
    }
    const { composerText } = await import('../../../../../../tests/composer-field')

    await check('an Enter pressed in the static New chat box starts the chat with its words', async () => {
      seedStore()
      const box = standBootBox('Fix the flaky test.', true)
      const view = await render({ initialSelection: { kind: 'conversation' }, bootComposer: true })
      await settle()
      assert.equal(box.isConnected, false, 'the box is gone once the field has its words')
      assert.equal(view.launches.length, 1, 'the held Enter started one chat')
      assert.equal(view.launches[0]?.prompt, 'Fix the flaky test.')
      view.unmount()
    })

    await check('words typed in the static New chat box wait in the field when no Enter was pressed', async () => {
      seedStore()
      const box = standBootBox('Draft the release notes', false)
      const view = await render({ initialSelection: { kind: 'conversation' }, bootComposer: true })
      await settle()
      assert.equal(box.isConnected, false)
      assert.equal(composerText(composerField(view.container)), 'Draft the release notes')
      assert.equal(view.launches.length, 0, 'nothing starts without an Enter')
      view.unmount()
    })

    await check('a panel that is not the door leaves the static New chat box alone', async () => {
      seedStore()
      const box = standBootBox('not for this panel', true)
      const view = await render({ initialSelection: { kind: 'conversation' } })
      await settle()
      assert.equal(box.isConnected, true)
      assert.equal(view.launches.length, 0)
      view.unmount()
      box.remove()
      delete (dom.window as unknown as Record<string, unknown>).builddogBootComposer
    })

    // ⌘⏎ (`chat.new.launchInBackground`): the launch ⏎ makes, marked to stay,
    // and the box empty and ready for the next one with every choice kept.
    const pressEnter = async (view: Harness, init: Record<string, unknown> = {}): Promise<void> => {
      const field = composerField(view.container)
      await act(async () => {
        field.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
        )
      })
    }

    await check('⌘⏎ at the door starts the chat and stays, the box emptied with its choices kept', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' }, launchesInBackground: true })
      await act(async () => typeIntoComposer(composerField(view.container), 'Fix the flaky test.'))
      await pressEnter(view, { metaKey: true })
      assert.equal(view.launches.length, 1, 'one press, one launch')
      assert.equal(view.launches[0]?.stay, true, 'the host is told to keep the door up')
      assert.equal(view.launches[0]?.prompt, 'Fix the flaky test.')
      assert.equal(view.launches[0]?.cli, 'claude-code')
      await settle()
      assert.equal(composerText(composerField(view.container)), '', 'the box is empty for the next task')
      assert.equal(view.closed(), 0, 'nothing closed the panel')
      // The next one goes out on the same engine.
      await act(async () => typeIntoComposer(composerField(view.container), 'Write the release notes.'))
      await pressEnter(view, { metaKey: true })
      assert.equal(view.launches.length, 2)
      assert.equal(view.launches[1]?.cli, 'claude-code')
      assert.equal(view.launches[1]?.kind, 'conversation')
      view.unmount()
    })

    await check('plain ⏎ at the door still opens the chat it starts', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' }, launchesInBackground: true })
      await act(async () => typeIntoComposer(composerField(view.container), 'hi'))
      await pressEnter(view)
      assert.equal(view.launches.length, 1)
      assert.equal(view.launches[0]?.stay, undefined)
      view.unmount()
    })

    await check('the door\'s layout is picked from the "+" menu, remembered for next time, and sent', async () => {
      seedStore()
      useWorkspaceStore.getState().setLastLayoutTemplate('conversation-only')
      const view = await render({ initialSelection: { kind: 'conversation' }, offersLayoutTemplates: true })
      const trigger = () => view.container.querySelector<HTMLElement>('[data-layout-template-trigger]')
      assert.equal(trigger(), null, 'Conversation only puts nothing on the strip')
      const menu = await openOptions(view)
      const row = menu?.querySelector<HTMLElement>('[data-composer-layout-template="true"]')
      assert.ok(row, 'the "+" offers the layout')
      await click(row!)
      const options = [...dom.window.document.querySelectorAll('[data-layout-template-option]')].map((option) => [
        option.getAttribute('data-layout-template-option'),
        option.getAttribute('aria-checked'),
      ])
      assert.deepEqual(options, [
        ['conversation-only', 'true'],
        ['files-left', 'false'],
        ['files-terminal', 'false'],
        ['files-browser-terminal', 'false'],
      ])
      await click(dom.window.document.querySelector('[data-layout-template-option="files-terminal"]')!)
      assert.equal(useWorkspaceStore.getState().appSettings.lastLayoutTemplateId, 'files-terminal')
      assert.equal(dom.window.document.querySelector('[aria-label="Options"][role="menu"]'), null, 'the pick closes it')
      // The glyph alone now stands on the strip, named for the template.
      assert.equal(trigger()?.getAttribute('data-layout-template-trigger'), 'files-terminal')
      assert.equal(trigger()?.getAttribute('aria-label'), 'Layout that new chats open with: Files and terminal')
      assert.equal(trigger()?.textContent, '', 'the glyph carries no name')
      await act(async () => typeIntoComposer(composerField(view.container), 'hi'))
      await pressEnter(view)
      assert.equal(view.launches[0]?.layoutTemplateId, 'files-terminal')
      view.unmount()

      // The next New chat starts on it, and its glyph opens the same list,
      // where Conversation only takes the glyph off the strip again.
      const next = await render({ initialSelection: { kind: 'conversation' }, offersLayoutTemplates: true })
      const glyph = () => next.container.querySelector<HTMLElement>('[data-layout-template-trigger]')
      assert.equal(glyph()?.getAttribute('data-layout-template-trigger'), 'files-terminal')
      await click(glyph()!)
      assert.equal(
        dom.window.document
          .querySelector('[data-layout-template-option="files-terminal"]')
          ?.getAttribute('aria-checked'),
        'true',
      )
      await click(dom.window.document.querySelector('[data-layout-template-option="conversation-only"]')!)
      assert.equal(useWorkspaceStore.getState().appSettings.lastLayoutTemplateId, 'conversation-only')
      assert.equal(glyph(), null)
      next.unmount()

      // A surface that does not offer it (the tab strip's "+") has no row and sends none.
      useWorkspaceStore.getState().setLastLayoutTemplate('files-left')
      const tab = await render({ initialSelection: { kind: 'conversation' } })
      assert.equal(tab.container.querySelector('[data-layout-template-trigger]'), null)
      const tabMenu = await openOptions(tab)
      assert.ok(tabMenu, 'the "+" menu is open')
      assert.equal(tabMenu!.querySelector('[data-composer-layout-template="true"]'), null)
      await act(async () => typeIntoComposer(composerField(tab.container), 'hi'))
      await pressEnter(tab)
      assert.equal(tab.launches[0]?.layoutTemplateId, undefined)
      tab.unmount()
      useWorkspaceStore.getState().setLastLayoutTemplate('conversation-only')
    })

    await check('⏎ on an empty box opens no chat, and New chat stays up', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' } })
      await pressEnter(view)
      assert.equal(view.launches.length, 0, 'a chat opens on the message that starts it')
      assert.equal(sendOf(view)?.hasAttribute('disabled'), true, 'the send waits for something to send')
      await act(async () => typeIntoComposer(composerField(view.container), 'hi'))
      assert.equal(sendOf(view)?.hasAttribute('disabled'), false)
      view.unmount()
    })

    await check('⌘⏎ where the panel cannot stay (a tab) is ⏎', async () => {
      seedStore()
      const view = await render({ initialSelection: { kind: 'conversation' } })
      await act(async () => typeIntoComposer(composerField(view.container), 'hi'))
      await pressEnter(view, { metaKey: true })
      assert.equal(view.launches.length, 1)
      assert.equal(view.launches[0]?.stay, undefined)
      view.unmount()
    })

    await check('⌘⏎ follows a rebind in the Shortcuts tab, and off it is ⏎', async () => {
      seedStore()
      const settings = useWorkspaceStore.getState().appSettings
      useWorkspaceStore.setState({
        appSettings: {
          ...settings,
          keybindings: { ...settings.keybindings, overrides: { 'chat.new.launchInBackground': ['Alt+Enter'] } },
        },
      } as never)
      const view = await render({ initialSelection: { kind: 'conversation' }, launchesInBackground: true })
      await act(async () => typeIntoComposer(composerField(view.container), 'one'))
      await pressEnter(view, { altKey: true })
      assert.equal(view.launches[0]?.stay, true, 'the rebound chord stays')
      await act(async () => typeIntoComposer(composerField(view.container), 'two'))
      await pressEnter(view, { metaKey: true })
      assert.equal(view.launches[1]?.stay, undefined, 'the old chord is plain ⏎ now')
      view.unmount()
      useWorkspaceStore.setState({ appSettings: settings } as never)
    })

    await check('a stay chord rebound to Alt and a letter matches the key, not the character it types', async () => {
      seedStore()
      const settings = useWorkspaceStore.getState().appSettings
      useWorkspaceStore.setState({
        appSettings: {
          ...settings,
          keybindings: { ...settings.keybindings, overrides: { 'chat.new.launchInBackground': ['Alt+K'] } },
        },
      } as never)
      const view = await render({ initialSelection: { kind: 'conversation' }, launchesInBackground: true })
      await act(async () => typeIntoComposer(composerField(view.container), 'one'))
      // Option+K on a Mac keyboard types "˚"; the key is still K.
      await act(async () => {
        composerField(view.container).dispatchEvent(
          new dom.window.KeyboardEvent('keydown', {
            key: '˚',
            code: 'KeyK',
            altKey: true,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
      assert.equal(view.launches.length, 1, 'the rebound chord starts the chat')
      assert.equal(view.launches[0]?.stay, true)
      view.unmount()
      useWorkspaceStore.setState({ appSettings: settings } as never)
    })

    await check('a ⌘⏎ launch that started nothing hands the prompt back', async () => {
      seedStore()
      const launches: Array<Record<string, unknown>> = []
      const view = await render({
        initialSelection: { kind: 'conversation' },
        launchesInBackground: true,
        onLaunch: (launch: Record<string, unknown>) => {
          launches.push(launch)
          return Promise.resolve(false)
        },
      })
      await act(async () => typeIntoComposer(composerField(view.container), 'Cut a worktree for this.'))
      await pressEnter(view, { metaKey: true })
      await settle()
      assert.equal(launches.length, 1)
      assert.equal(composerText(composerField(view.container)), 'Cut a worktree for this.')
      view.unmount()
    })

    await check(
      'one that started nothing after the next was begun, or after New chat was left, goes to Drafts',
      async () => {
        seedStore()
        const drafts = await import('./newChatDraft')
        drafts.resetNewChatDraftsForTests()
        let answer: (started: boolean) => void = () => undefined
        const props = {
          initialSelection: { kind: 'conversation' },
          launchesInBackground: true,
          draftKey: 'window-a',
          folderPath: '/proj',
          onLaunch: () => new Promise<boolean>((resolve) => (answer = resolve)),
        }
        const kept = () => drafts.listNewChatDrafts().map(({ draft }) => [draft.prompt, draft.folderPath])
        try {
          const view = await render(props)
          await typePrompt(view, 'Cut a worktree for this.')
          await pressEnter(view, { metaKey: true })
          await typePrompt(view, 'The next task.')
          await act(async () => answer(false))
          assert.equal(composerText(composerField(view.container)), 'The next task.', 'what is being typed stays')
          assert.deepEqual(kept()[0], ['Cut a worktree for this.', '/proj'])
          assert.equal(kept().length, 2)

          await typePrompt(view, 'And another.')
          await pressEnter(view, { metaKey: true })
          view.unmount()
          await act(async () => answer(false))
          assert.deepEqual(kept()[0], ['And another.', '/proj'])
        } finally {
          drafts.resetNewChatDraftsForTests()
        }
      },
    )

    const nameWorktree = async (view: Harness, name: string): Promise<HTMLInputElement> => {
      const field = view.container.querySelector<HTMLInputElement>('input[aria-label^="Worktree name"]')
      assert.ok(field, 'the door offers the worktree name')
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(field, name)
        field!.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
      return field!
    }

    await check('⌘⏎ with a named worktree leaves the next chat to make up its own', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const view = await render({
        initialSelection: { kind: 'conversation' },
        launchesInBackground: true,
        draftKey: 'w',
      })
      const name = await nameWorktree(view, 'fix-login')
      await act(async () => typeIntoComposer(composerField(view.container), 'Fix the login.'))
      await pressEnter(view, { metaKey: true })
      await settle()
      assert.deepEqual(view.launches[0]?.worktree, { name: 'fix-login' })
      assert.equal(name.value, '', 'the name went with the chat it was typed for')
      await act(async () => typeIntoComposer(composerField(view.container), 'Write the notes.'))
      await pressEnter(view, { metaKey: true })
      assert.deepEqual(
        view.launches[1]?.worktree,
        { name: '' },
        'the next one is still in a worktree, made up at start',
      )
      view.unmount()
      resetNewChatDraftsForTests()
    })

    await check('a ⌘⏎ launch that started nothing hands the worktree name back too', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const view = await render({
        initialSelection: { kind: 'conversation' },
        launchesInBackground: true,
        draftKey: 'w',
        onLaunch: () => Promise.resolve(false),
      })
      const name = await nameWorktree(view, 'fix-login')
      await act(async () => typeIntoComposer(composerField(view.container), 'Fix the login.'))
      await pressEnter(view, { metaKey: true })
      await settle()
      assert.equal(name.isConnected ? name.value : null, 'fix-login')
      view.unmount()
      resetNewChatDraftsForTests()
    })

    await check('a chat on an SSH machine offers Worktree where its folder there is a repository', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const asked: string[] = []
      // The machine's own Studio answers for its folders; a folder of notes
      // there is no repository.
      pairedStudio.answers['files.repoRoot'] = (params, connectionId) => {
        const folder = String(params.folderPath)
        asked.push(`${connectionId} ${folder}`)
        return { repoRoot: folder.endsWith('/notes') ? null : folder }
      }
      remoteLaunches.length = 0
      api.containersEnabled = true
      api.sshEnvironmentsList = async () => [
        {
          id: 'ssh-1',
          label: 'build-box',
          destination: 'dev@build-box',
          resolved: { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null },
          environmentId: null,
          settings: {},
          addedAt: 0,
          state: 'connected',
          stateText: 'Connected',
          working: false,
          action: null,
          server: null,
          notes: [],
        },
      ]
      try {
        // The door, which starts a chat in a worktree of its own.
        const view = await render(scheduleProps({ draftKey: 'w' }))
        await settle()
        await pickMachineFolder(view, 'ssh:ssh-1', '/home/dev/notes')
        assert.equal(
          view.container.querySelector('input[aria-label^="Worktree name"], [aria-label="Run in a worktree"]'),
          null,
          'no Worktree for a folder that is not a repository there',
        )
        await typeFolderOnChip(view, '/home/dev/app/')
        assert.ok(asked.includes('ssh:ssh-1 /home/dev/app'), `the machine is asked of its folder: ${asked.join(', ')}`)
        await nameWorktree(view, 'fix-login')
        await typePrompt(view, 'Fix the login.')
        await click(sendOf(view)!)
        await settle()
        assert.equal(view.launches.length, 0, 'nothing starts on this computer')
        assert.equal(remoteLaunches.length, 1)
        assert.equal(remoteLaunches[0]?.route, 'ssh:ssh-1', 'the one launch, on that machine')
        assert.equal(remoteLaunches[0]?.folder, '/home/dev/app', 'in its folder there, as it spells it')
        assert.deepEqual(
          remoteLaunches[0]?.worktree,
          { kind: 'new', name: 'fix-login' },
          'the chat asks for its worktree there',
        )
        view.unmount()
      } finally {
        delete pairedStudio.answers['files.repoRoot']
        delete api.containersEnabled
        delete api.sshEnvironmentsList
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
      }
    })

    await check('a folder typed for another machine opens Worktree where that project left it there', async () => {
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const remembered = new Map<string, boolean>([['/home/dev/app', false]])
      const writes: Array<Record<string, unknown>> = []
      pairedStudio.capabilities.add('new-chat-memory')
      pairedStudio.answers['files.repoRoot'] = (params) => ({ repoRoot: String(params.folderPath) })
      pairedStudio.answers['newChatMemory.get'] = (params) => ({
        projectRoot: String(params.folder),
        worktree: remembered.get(String(params.folder)) ?? true,
      })
      pairedStudio.answers['newChatMemory.set'] = (params, connectionId) => {
        writes.push({ connectionId, folder: params.folder, worktree: params.worktree })
        return { projectRoot: String(params.folder), worktree: params.worktree }
      }
      api.containersEnabled = true
      api.sshEnvironmentsList = async () => [
        {
          id: 'ssh-1',
          label: 'build-box',
          destination: 'dev@build-box',
          resolved: { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null },
          environmentId: null,
          settings: {},
          addedAt: 0,
          state: 'connected',
          stateText: 'Connected',
          working: false,
          action: null,
          server: null,
          notes: [],
        },
      ]
      try {
        const view = await render(scheduleProps({ draftKey: 'w' }))
        await settle()
        await pickMachineFolder(view, 'ssh:ssh-1', '/home/dev/app/')
        const chip = () => view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip')
        assert.equal(chip(), 'off', 'the project there was left with No worktree')
        await click(view.container.querySelector('button[aria-label="Run in a worktree"]')!)
        await settle()
        assert.equal(chip(), 'on')
        assert.deepEqual(writes, [{ connectionId: 'ssh:ssh-1', folder: '/home/dev/app', worktree: true }])
        view.unmount()
      } finally {
        pairedStudio.capabilities.delete('new-chat-memory')
        delete pairedStudio.answers['files.repoRoot']
        delete pairedStudio.answers['newChatMemory.get']
        delete pairedStudio.answers['newChatMemory.set']
        delete api.containersEnabled
        delete api.sshEnvironmentsList
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
      }
    })

    await check('a folder typed for another machine shows its knowledge base beside its worktree setting', async () => {
      // The integration review's F4: the Worktree chip followed a typed
      // folder, but the knowledge chip read only a picked project, so it
      // vanished and the "+" offered no Knowledge base row there.
      seedStore()
      const { resetNewChatDraftsForTests } = await import('./newChatDraft')
      resetNewChatDraftsForTests()
      const api = (dom.window as unknown as { api: Record<string, unknown> }).api
      const asked: Array<{ connectionId: string; folder: unknown }> = []
      pairedStudio.capabilities.add('new-chat-memory')
      pairedStudio.capabilities.add('knowledge-base')
      pairedStudio.answers['files.repoRoot'] = (params) => ({ repoRoot: String(params.folderPath) })
      pairedStudio.answers['newChatMemory.get'] = (params) => ({ projectRoot: String(params.folder), worktree: false })
      pairedStudio.answers['knowledgeBase.get'] = (params, connectionId) => {
        asked.push({ connectionId, folder: params.folder })
        return {
          projectRoot: String(params.folder),
          knowledgeBase: { kind: 'folder', path: '/home/dev/notes' },
          home: '/home/dev',
          choices: { folders: [], mcpServers: [] },
        }
      }
      api.containersEnabled = true
      api.sshEnvironmentsList = async () => [
        {
          id: 'ssh-1',
          label: 'build-box',
          destination: 'dev@build-box',
          resolved: { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null },
          environmentId: null,
          settings: {},
          addedAt: 0,
          state: 'connected',
          stateText: 'Connected',
          working: false,
          action: null,
          server: null,
          notes: [],
        },
      ]
      try {
        const view = await render(scheduleProps({ draftKey: 'w' }))
        await settle()
        await pickMachineFolder(view, 'ssh:ssh-1', '/home/dev/app/')
        await settle()
        const worktreeChip = view.container.querySelector('[data-worktree-chip]')?.getAttribute('data-worktree-chip')
        assert.equal(worktreeChip, 'off', 'the Worktree chip follows the typed folder')
        assert.deepEqual(
          asked.at(-1),
          { connectionId: 'ssh:ssh-1', folder: '/home/dev/app' },
          'the knowledge base is asked of that machine, about the same folder',
        )
        const knowledgeChip = view.container.querySelector('[data-knowledge-chip]')
        assert.ok(knowledgeChip, 'and the knowledge chip shows it')
        assert.match(knowledgeChip.getAttribute('aria-label') ?? '', /notes/u)
        view.unmount()

        // A folder there that is not a repository has no worktree to remember,
        // but it still has a knowledge base.
        pairedStudio.answers['files.repoRoot'] = () => ({ repoRoot: null })
        resetNewChatDraftsForTests()
        const plain = await render(scheduleProps({ draftKey: 'w2' }))
        await settle()
        await pickMachineFolder(plain, 'ssh:ssh-1', '/home/dev/notes-only/')
        await settle()
        assert.deepEqual(asked.at(-1), { connectionId: 'ssh:ssh-1', folder: '/home/dev/notes-only' })
        assert.ok(plain.container.querySelector('[data-knowledge-chip]'), 'the knowledge chip shows for a plain folder')
        plain.unmount()

        // "Don't use a knowledge base" takes the chip away once the machine
        // has answered. Nothing takes its place, so focus goes to the "+",
        // and Tab and Enter go on from there.
        let release: () => void = () => {}
        const cleared = new Set<string>()
        const answerGet = pairedStudio.answers['knowledgeBase.get']!
        pairedStudio.answers['knowledgeBase.get'] = (params, connectionId) =>
          cleared.has(String(params.folder))
            ? {
                projectRoot: String(params.folder),
                knowledgeBase: null,
                home: '/home/dev',
                choices: { folders: [], mcpServers: [] },
              }
            : answerGet(params, connectionId)
        pairedStudio.answers['knowledgeBase.set'] = (params) =>
          new Promise((resolve) => {
            release = () => {
              cleared.add(String(params.folder))
              resolve({
                projectRoot: String(params.folder),
                knowledgeBase: null,
                home: '/home/dev',
                choices: { folders: [], mcpServers: [] },
              })
            }
          })
        const dropKnowledge = async (view: Harness): Promise<HTMLElement> => {
          const chip = view.container.querySelector<HTMLElement>('[data-knowledge-chip="true"]')
          assert.ok(chip, 'the knowledge chip is on the strip')
          await click(chip!)
          await settle()
          const none = dom.window.document.querySelector('[data-knowledge-none="true"]')
          assert.ok(none, "the chip's menu offers Don't use a knowledge base")
          await click(none!)
          await settle()
          return chip!
        }
        resetNewChatDraftsForTests()
        const dropped = await render(scheduleProps({ draftKey: 'w3' }))
        await settle()
        await pickMachineFolder(dropped, 'ssh:ssh-1', '/home/dev/kb-off/')
        await settle()
        const chip = await dropKnowledge(dropped)
        assert.ok(focused(chip), 'the menu hands focus back to the chip while it waits')
        release()
        await settle()
        assert.ok(!dropped.container.querySelector('[data-knowledge-chip]'), 'the chip goes')
        assert.ok(
          focused(dropped.container.querySelector('[data-composer-options="true"]')),
          'and focus lands on the "+"',
        )
        dropped.unmount()

        // Focus that has moved on while the machine answers stays where it went.
        resetNewChatDraftsForTests()
        const movedOn = await render(scheduleProps({ draftKey: 'w4' }))
        await settle()
        await pickMachineFolder(movedOn, 'ssh:ssh-1', '/home/dev/kb-moved/')
        await settle()
        await dropKnowledge(movedOn)
        const prompt = composerField(movedOn.container)
        act(() => prompt.focus())
        release()
        await settle()
        assert.ok(!movedOn.container.querySelector('[data-knowledge-chip]'), 'the chip goes')
        assert.ok(focused(prompt), 'the prompt keeps focus')
        movedOn.unmount()
      } finally {
        delete pairedStudio.answers['knowledgeBase.set']
        pairedStudio.capabilities.delete('new-chat-memory')
        pairedStudio.capabilities.delete('knowledge-base')
        delete pairedStudio.answers['files.repoRoot']
        delete pairedStudio.answers['newChatMemory.get']
        delete pairedStudio.answers['knowledgeBase.get']
        delete api.containersEnabled
        delete api.sshEnvironmentsList
        resetRememberedMachineForTests()
        resetNewChatDraftsForTests()
      }
    })

    await check(
      '"+" ▸ Container is there with SSH machines off: a fresh container on this computer, and one made here before',
      async () => {
        seedStore()
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        // Containers are on and SSH machines are not, so main lists only the containers on this computer.
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => [
          {
            id: '0123456789abcdef',
            label: 'sandbox',
            destination: 'builddog-0123456789abcdef',
            resolved: null,
            environmentId: null,
            settings: {},
            addedAt: 0,
            state: 'idle',
            stateText: 'Not connected',
            working: false,
            action: 'connect',
            server: null,
            notes: [],
            container: {
              host: { kind: 'local' },
              name: 'builddog-0123456789abcdef',
              image: 'builddog-agent:0123456789ab',
              createdAt: 0,
            },
          },
        ]
        api.containerDockerStatus = async () => ({ state: 'ready', words: '', imageReady: true, canStart: null })
        // An earlier check's answer from this computer, which had no Docker, is not kept.
        forgetPlaceAnswer(api, { kind: 'local' })
        try {
          const view = await render(scheduleProps())
          await settle()
          const menu = await openOptions(view)
          const row = menu?.querySelector('[data-composer-container="true"]')
          assert.ok(row, 'the "+" has a Container row')
          await click(row!)
          await settle()
          const page = dom.window.document.querySelector('[data-sliding-menu-page="container"][data-active="true"]')
          assert.ok(page, 'the row slides to where this chat runs')
          assert.match(page!.textContent ?? '', /sandboxon this /u)
          assert.deepEqual(
            [...page!.querySelectorAll('[data-container-fresh]')].map((each) =>
              each.getAttribute('data-container-fresh'),
            ),
            ['local'],
            'a fresh container on this computer, and at no SSH machine',
          )
          view.unmount()
        } finally {
          delete api.containersEnabled
          delete api.sshEnvironmentsList
          delete api.containerDockerStatus
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      'New chat left while its container is set up comes back to the setup, and starts nothing twice',
      async () => {
        seedStore()
        const drafts = await import('./newChatDraft')
        drafts.resetNewChatDraftsForTests()
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => []
        api.containerDockerStatus = async () => ({ state: 'ready', words: '', imageReady: true, canStart: null })
        forgetPlaceAnswer(api, { kind: 'local' })
        const sent: Array<{
          container?: unknown
          onContainerSetup: (setup: { steps: string[]; failed?: string }) => void
          done: () => void
        }> = []
        const props = scheduleProps({
          draftKey: 'window-a',
          onLaunchRemote: (launch: (typeof sent)[number]) =>
            new Promise<void>((resolve) => sent.push({ ...launch, done: resolve })),
        })
        const ready = (view: Harness) => !(sendOf(view) as HTMLButtonElement).disabled
        try {
          const first = await render(props)
          await settle()
          await click((await openOptions(first))!.querySelector('[data-composer-container="true"]')!)
          await settle()
          await click(dom.window.document.querySelector('[data-container-fresh="local"]')!)
          await settle()
          await typePrompt(first, 'Upgrade the bundler.')
          await click(sendOf(first)!)
          assert.deepEqual(sent[0]?.container, { place: { kind: 'local' } })
          first.unmount()
          sent[0]!.onContainerSetup({ steps: ['Cloning the project…'] })

          const back = await render(props)
          await settle()
          assert.match(back.text(), /Cloning the project…/u, 'the setup is shown where it has got to')
          assert.equal(ready(back), false, 'and the message cannot be sent again')
          await pressEnter(back)
          assert.equal(sent.length, 1)
          assert.equal(back.launches.length, 0, 'nor started on this computer')
          back.unmount()

          // It fails while the person is away: the next look says so, and Try again asks for a container.
          sent[0]!.onContainerSetup({ steps: [], failed: 'Docker stopped.' })
          sent[0]!.done()
          await settle()
          const failed = await render(props)
          await settle()
          assert.match(failed.text(), /Docker stopped\./u)
          assert.ok(ready(failed))
          await click(sendOf(failed)!)
          assert.equal(sent.length, 2)
          assert.deepEqual(sent[1]?.container, { place: { kind: 'local' } }, 'still in a container')
          assert.equal(failed.launches.length, 0)
          sent[1]!.done()
          await settle()
          assert.doesNotMatch(failed.text(), /Setting up a fresh container/u, 'a chat that started leaves no setup')
          failed.unmount()

          // Docker no longer answers: the chat is refused, never started on this computer.
          api.containerDockerStatus = async () => ({ state: 'stopped', words: '', imageReady: false, canStart: null })
          forgetPlaceAnswer(api, { kind: 'local' })
          const stopped = await render(props)
          await settle()
          await click(sendOf(stopped)!)
          assert.equal(stopped.launches.length, 0)
          assert.equal(sent.length, 2)
          stopped.unmount()
        } finally {
          delete api.containersEnabled
          delete api.sshEnvironmentsList
          delete api.containerDockerStatus
          drafts.resetNewChatDraftsForTests()
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      'a place picked by hand replaces a container that cannot be made, and a remembered machine does not',
      async () => {
        const drafts = await import('./newChatDraft')
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => [
          {
            id: 'ssh-1',
            label: 'build-box',
            destination: 'build-box',
            resolved: null,
            environmentId: null,
            settings: {},
            addedAt: 0,
            state: 'connected',
            stateText: 'Connected',
            working: false,
            action: null,
            server: null,
            notes: [],
          },
        ]
        const docker = (state: 'ready' | 'stopped') => {
          api.containerDockerStatus = async () => ({ state, words: '', imageReady: state === 'ready', canStart: null })
          forgetPlaceAnswer(api, { kind: 'local' })
        }
        const props = scheduleProps({ draftKey: 'window-a' })
        const heldContainer = () => drafts.readNewChatDraft('window-a')?.container
        // New chat opened again on a draft whose container can no longer be made.
        const reopened = async (door = props, meanwhile?: () => Promise<void>): Promise<Harness> => {
          seedStore()
          drafts.resetNewChatDraftsForTests()
          docker('ready')
          const first = await render(door)
          await settle()
          await click((await openOptions(first))!.querySelector('[data-composer-container="true"]')!)
          await settle()
          await click(dom.window.document.querySelector('[data-container-fresh="local"]')!)
          await settle()
          await typePrompt(first, 'Upgrade the bundler.')
          first.unmount()
          docker('stopped')
          await meanwhile?.()
          const back = await render(door)
          await settle()
          assert.deepEqual(heldContainer(), { kind: 'local' }, 'the draft still holds its container')
          return back
        }
        try {
          resetRememberedMachineForTests()
          const here = await reopened()
          await click(sendOf(here)!)
          assert.equal(here.launches.length, 0, 'refused until the person picks a place')
          await click(here.container.querySelector('[data-machine-trigger="true"]')!)
          await click(dom.window.document.querySelector('[data-machine-route="local"]')!)
          await settle()
          assert.equal(heldContainer(), null, 'the draft lets the container go')
          await click(sendOf(here)!)
          await settle()
          assert.equal(here.launches.length, 1, 'This device, picked by hand, starts the chat here')
          here.unmount()

          const sentBefore = remoteLaunches.length
          const away = await reopened()
          await pickMachineFolder(away, 'ssh:ssh-1', '/home/dev/app')
          assert.equal(heldContainer(), null)
          await click(sendOf(away)!)
          await settle()
          assert.equal(remoteLaunches.length, sentBefore + 1, 'the machine picked gets the chat')
          assert.equal(away.launches.length, 0)
          away.unmount()

          // Another New chat picks the machine, so this one opens on it by itself.
          const remembered = await reopened(props, async () => {
            const other = await render(scheduleProps({ draftKey: 'window-b' }))
            await settle()
            await pickMachineFolder(other, 'ssh:ssh-1', '/home/dev/app')
            other.unmount()
          })
          assert.match(
            remembered.container.querySelector('[data-machine-trigger="true"]')?.textContent ?? '',
            /build-box/u,
          )
          await click(sendOf(remembered)!)
          await settle()
          assert.equal(remoteLaunches.length, sentBefore + 1, 'which is no choice of the person, so it is refused')
          assert.equal(remembered.launches.length, 0)
          assert.deepEqual(heldContainer(), { kind: 'local' })
          // A folder on it, picked in the project chip, is one.
          await typeFolderOnChip(remembered, '/home/dev/site')
          assert.equal(heldContainer(), null)
          await click(sendOf(remembered)!)
          await settle()
          assert.equal(remoteLaunches.length, sentBefore + 2, 'the chat starts in the folder picked')
          assert.equal(remembered.launches.length, 0)
          remembered.unmount()

          // The hint about a slow folder moves the chat to the faster machine.
          resetRememberedMachineForTests()
          hostsAnswer = {
            hosts: [
              { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
              { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl', state: 'ready', enabled: true },
            ],
            wsl: { available: true },
          }
          const onDrive = scheduleProps({ draftKey: 'window-a', folderPath: 'C:\\Users\\dev\\repo' })
          seedStore()
          drafts.resetNewChatDraftsForTests()
          const inUbuntu = await render(onDrive)
          await settle()
          await click(inUbuntu.container.querySelector('[data-machine-trigger="true"]')!)
          await click(dom.window.document.querySelector('[data-machine-route="wsl:Ubuntu"]')!)
          await settle()
          inUbuntu.unmount()
          const slow = await reopened(onDrive)
          await click(sendOf(slow)!)
          assert.equal(slow.launches.length, 0, 'refused before the hint is used')
          const faster = [...slow.container.querySelectorAll('button')].find((button) =>
            /Run on This PC/u.test(button.textContent ?? ''),
          )
          assert.ok(faster, 'the hint offers the faster machine')
          await click(faster!)
          await settle()
          assert.equal(heldContainer(), null)
          await click(sendOf(slow)!)
          await settle()
          assert.equal(slow.launches.length, 1, 'the chat starts on the faster machine')
          assert.equal(slow.launches[0]?.hostId ?? 'local', 'local') // chat-locality-allow: the launch's machine
          slow.unmount()
        } finally {
          hostsAnswer = { hosts: [], wsl: null }
          delete api.containersEnabled
          delete api.sshEnvironmentsList
          delete api.containerDockerStatus
          drafts.resetNewChatDraftsForTests()
          resetRememberedMachineForTests()
        }
      },
    )

    await check(
      '"+" ▸ Container: a container is a machine, picked from its page or the machine chip, the cube takes the machine chip\'s place, and nothing makes one by hand',
      async () => {
        seedStore()
        const api = (dom.window as unknown as { api: Record<string, unknown> }).api
        const machine = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
          id,
          label,
          destination: id,
          resolved: null,
          environmentId: null,
          settings: {},
          addedAt: 0,
          state: 'connected',
          stateText: 'Connected',
          working: false,
          action: null,
          server: null,
          notes: [],
          ...extra,
        })
        const container = (id: string, label: string, host: Record<string, unknown>) =>
          machine(id, label, {
            destination: `builddog-${id}`,
            container: {
              host,
              name: `builddog-${id}`,
              image: 'builddog-agent:0123456789ab',
              createdAt: 0,
            },
          })
        api.containersEnabled = true
        api.sshEnvironmentsList = async () => [
          machine('ssh-1', 'build-box'),
          container('0123456789abcdef', 'sandbox', { kind: 'local' }),
          container('fedcba9876543210', 'scratch', { kind: 'ssh', machine: 'ssh-1' }),
        ]
        api.containerDockerStatus = async () => ({
          state: 'ready',
          words: 'Docker 29.2.1 is running on this Mac (Colima).',
          imageReady: true,
          canStart: null,
        })
        try {
          // The Container page of the "+" menu, opened from a fresh menu.
          const containerPage = async (view: Harness): Promise<Element> => {
            const menu = await openOptions(view)
            const row = menu?.querySelector('[data-composer-container="true"]')
            assert.ok(row, 'the "+" has a Container row')
            await click(row!)
            await settle()
            const page = dom.window.document.querySelector('[data-sliding-menu-page="container"][data-active="true"]')
            assert.ok(page, 'the row slides to where this chat runs')
            return page!
          }
          const cube = (view: Harness) => view.container.querySelector<HTMLElement>('[data-container-trigger="true"]')
          const machineChip = (view: Harness) => view.container.querySelector('[data-machine-trigger="true"]')

          const view = await render(scheduleProps())
          await settle()
          // No container: the machine chip, and no "No container" chip beside it.
          assert.equal(cube(view), null, 'no cube until a container is picked')
          assert.ok(machineChip(view), 'the machine chip is on the strip')
          assert.doesNotMatch(view.container.textContent ?? '', /No container/u)
          // A container is a machine: the machine chip lists it too.
          await click(machineChip(view)!)
          assert.ok(
            dom.window.document.querySelector('[data-machine-route="ssh:0123456789abcdef"]'),
            'listed as a machine',
          )
          await click(machineChip(view)!)
          // The page: the machine outside a container, ticked, and each container
          // with where it runs. Nothing makes a container by hand any more.
          const page = await containerPage(view)
          const none = page.querySelector('[data-container-option="none"]')!
          assert.equal(none.textContent, 'This device')
          assert.equal(none.getAttribute('aria-checked'), 'true')
          assert.match(page.textContent ?? '', /sandboxon this /u)
          assert.match(page.textContent ?? '', /scratchon build-box/u)
          assert.equal(page.querySelector('[data-container-new="true"]'), null, 'no New container…')
          await click(page.querySelector('[data-container-option="0123456789abcdef"]')!)
          await settle()
          assert.equal(
            dom.window.document.querySelector('[aria-label="Options"][role="menu"]'),
            null,
            'a pick closes the menu',
          )
          // The cube stands in the machine chip's place, naming the container and where it runs.
          assert.ok(cube(view), 'the cube is on the strip once a container is picked')
          assert.equal(cube(view)!.querySelector('[data-container-name="true"]')?.textContent, 'sandbox')
          assert.match(cube(view)!.textContent ?? '', /on this /u)
          assert.equal(machineChip(view), null, "in the machine chip's place")
          assert.ok(
            focused(view.container.querySelector('[data-composer-options="true"]')),
            'picked from the "+", focus stays on the "+", which is still there',
          )
          // The "+" row says the container picked.
          const reopened = await openOptions(view)
          assert.match(reopened?.querySelector('[data-composer-container="true"]')?.textContent ?? '', /sandbox/u)
          await click(view.container.querySelector('button[aria-label="Options"]')!)
          // The folder is typed as for any machine.
          await typeFolderOnChip(view, '/home/node/work/proj')
          assert.equal(typedFolderOf(view), '/home/node/work/proj')
          await typePrompt(view, 'Fix the login.')
          await click(sendOf(view)!)
          await settle()
          assert.equal(view.launches.length, 0)
          assert.equal(remoteLaunches.at(-1)?.route, 'ssh:0123456789abcdef')
          assert.equal(remoteLaunches.at(-1)?.folder, '/home/node/work/proj')
          view.unmount()

          // A new chat opens on the machine picked last, which was the
          // container; each case below starts from this computer.
          resetRememberedMachineForTests()
          // From an SSH machine: the page's first row is that machine, and
          // leaving the container goes back to it, in its folder.
          const onSsh = await render(scheduleProps())
          await settle()
          await pickMachineFolder(onSsh, 'ssh:ssh-1', '/home/dev/app')
          const sshPage = await containerPage(onSsh)
          const first = sshPage.querySelector('[data-container-option="none"]')!
          assert.equal(first.textContent, 'build-box')
          assert.equal(first.getAttribute('aria-checked'), 'true')
          await click(sshPage.querySelector('[data-container-option="fedcba9876543210"]')!)
          await settle()
          assert.equal(cube(onSsh)?.querySelector('[data-container-name="true"]')?.textContent, 'scratch')
          assert.match(cube(onSsh)?.textContent ?? '', /on build-box/u)
          // The cube opens the same rows, and its first row is still build-box.
          await click(cube(onSsh)!)
          await settle()
          const back = dom.window.document.querySelector('[data-container-option="none"]')!
          assert.equal(back.textContent, 'build-box')
          assert.equal(back.getAttribute('aria-checked'), 'false')
          await click(back)
          await settle()
          await settle()
          assert.equal(cube(onSsh), null, 'out of the container, the cube goes')
          assert.ok(machineChip(onSsh), 'and the machine chip is back')
          assert.ok(focused(machineChip(onSsh)), "with focus, so Tab and Enter go on from the chip in the cube's place")
          assert.equal(typedFolderOf(onSsh), '/home/dev/app', 'on build-box again, in its folder')
          onSsh.unmount()

          // Leaving a container for this computer goes back to the project the
          // door was on, even when a project picked in the container has a
          // local copy here (which the machine chip's This device would pick).
          resetRememberedMachineForTests()
          const other = { canonicalKey: 'github.com/acme/other', remoteUrl: '', name: 'other' }
          localIdentityAnswer = (folderPath) => (folderPath === '/other' ? other : null)
          machineBrowse = (connectionId) => ({
            connectionId,
            reachable: true,
            unreachableReason: null,
            unauthorized: false,
            scopes: ['workspace:operate'],
            workspaces:
              connectionId === 'ssh:0123456789abcdef'
                ? [
                    {
                      id: 'w-other',
                      name: 'other',
                      mode: 'standard',
                      folderPath: '/home/node/work/other',
                      repository: other,
                    },
                  ]
                : [],
            gaps: [],
          })
          const selectedProjects: string[] = []
          const local = await render(
            scheduleProps({
              projectOptions: [
                { path: '/proj', label: 'proj' },
                { path: '/other', label: 'other' },
              ],
              onSelectProject: (path: string) => selectedProjects.push(path),
            }),
          )
          await settle()
          const localPage = await containerPage(local)
          await click(localPage.querySelector('[data-container-option="0123456789abcdef"]')!)
          await settle()
          await click(local.container.querySelector('[data-project-trigger="true"]')!)
          await settle()
          await settle()
          const otherRow = dom.window.document.querySelector('[data-remote-project="/home/node/work/other"]')
          assert.ok(otherRow, 'the container lists its project')
          await click(otherRow!)
          await settle()
          await click(cube(local)!)
          await settle()
          await click(dom.window.document.querySelector('[data-container-option="none"]')!)
          await settle()
          assert.deepEqual(
            selectedProjects,
            [],
            "the door stays on /proj, not the local copy of the container's project",
          )
          assert.equal(cube(local), null)
          assert.ok(focused(machineChip(local)), 'This device: the machine chip takes focus')
          local.unmount()
          localIdentityAnswer = () => null

          // Picked from the machine chip, a container takes its place too.
          resetRememberedMachineForTests()
          const fromMachines = await render(scheduleProps())
          await settle()
          await pickMachineFolder(fromMachines, 'ssh:0123456789abcdef', '/home/node/work/app')
          assert.equal(cube(fromMachines)?.querySelector('[data-container-name="true"]')?.textContent, 'sandbox')
          assert.equal(machineChip(fromMachines), null)
          assert.ok(focused(cube(fromMachines)), 'and the cube takes focus with it')
          fromMachines.unmount()
        } finally {
          delete api.containersEnabled
          delete api.sshEnvironmentsList
          delete api.containerDockerStatus
          resetRememberedMachineForTests()
        }
      },
    )

    if (failures > 0) {
      console.error(`NewAgentPanel.launch.test.tsx: ${failures} failing check(s)`)
      process.exit(1)
    }
    console.log('NewAgentPanel.launch.test.tsx: ok')
  }

  await main()
})
