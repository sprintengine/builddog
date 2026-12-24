import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'

test('ProjectSourceMenu', async () => {
  // The project selector's sources.
  // The Git step's repo machinery is the shipped
  // The clone code is pinned by its own tests; what this file pins is
  // the selector's own anatomy, and the stepped Git view's behaviour: step swap,
  // back with state preserved, inline clone error, a failed clone leaving the
  // selection untouched, and Escape from the Git step.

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
  anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.requestAnimationFrame = (cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(0), 0)
  anyGlobal.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id)
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true

  type ProgressListener = (progress: Record<string, unknown>) => void
  const progressListeners = new Set<ProgressListener>()
  const cancelled: string[] = []
  ;(dom.window as unknown as { api: Record<string, unknown> }).api = {
    platform: 'darwin',
    onRepositoryCloneProgress: (cb: ProgressListener) => {
      progressListeners.add(cb)
      return () => progressListeners.delete(cb)
    },
    cancelRepositoryClone: async (cloneId: string) => {
      cancelled.push(cloneId)
    },
  }

  async function main(): Promise<void> {
    const React = (await import('react')).default
    const { act } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { ProjectSourceMenu } = await import('./ProjectSourceMenu')
    type ProjectCloneResult = import('./ProjectSourceMenu').ProjectCloneResult
    const { Popover } = await import('../../ui/Popover')

    let failures = 0
    const check = async (name: string, fn: () => Promise<void> | void): Promise<void> => {
      try {
        await fn()
        console.log(`ok - ${name}`)
      } catch (error) {
        failures += 1
        console.error(`not ok - ${name}`)
        console.error(error)
      }
    }

    const noClone = async () => ({ ok: false as const, message: 'unused' })
    const markup = renderToStaticMarkup(
      <ProjectSourceMenu
        options={[
          { path: '/w/builddog', label: 'builddog' },
          { path: '/w/toolbox', label: 'toolbox' },
          { path: '/w/old-repo', label: 'old-repo' },
        ]}
        selectedPath="/w/builddog"
        defaultParent="/w"
        onSelect={() => {}}
        onBrowse={() => {}}
        onClone={noClone}
        onClose={() => {}}
      />,
    )

    await check('the selector opens on a search field over the project rows', () => {
      assert.match(markup, /aria-label="Search projects"/)
      const search = markup.indexOf('Search projects')
      const firstRow = markup.indexOf('builddog')
      assert.ok(search !== -1 && firstRow !== -1 && search < firstRow, 'search leads the list')
    })

    await check('project rows are stacked menu items: name over mono path, selection by bg.selected', () => {
      assert.match(markup, /role="menuitemradio" aria-checked="true"/)
      assert.match(markup, /font-mono/, 'the path reads in the mono voice')
      assert.match(markup, /--bg-selected/, 'the choice wears the neutral selection wash')
    })

    await check('the body is the list layer, not a second menu: the hosting popover surface carries the role', () => {
      assert.doesNotMatch(markup, /role="menu"/, 'no nested role="menu"')
    })

    await check('every project is one list in the order given, with no Recent section below it', () => {
      assert.doesNotMatch(markup, /aria-label="Recent"/)
      assert.doesNotMatch(markup, />Recent</)
      const order = ['builddog', 'toolbox', 'old-repo'].map((name) => markup.indexOf(`/w/${name}`))
      assert.ok(
        order.every((at, index) => at !== -1 && (index === 0 || at > order[index - 1])),
        'in the host order',
      )
    })

    await check('the ways to a project not in the list sit under it: Open a folder…, then the two that slide', () => {
      assert.match(markup, /role="separator"/)
      const search = markup.indexOf('Search projects')
      const lastProject = markup.indexOf('/w/old-repo')
      const separator = markup.indexOf('role="separator"')
      const open = markup.indexOf('Open a folder…')
      const importGit = markup.indexOf('Import from Git')
      assert.ok(search < lastProject && lastProject < separator, 'the projects under the search, then the rule')
      assert.ok(separator < open && open < importGit, 'Open a folder… first under it, then Import from Git')
      assert.match(
        markup,
        /data-project-source="git"[^>]*aria-haspopup="menu"|aria-haspopup="menu"[^>]*data-project-source="git"/,
      )
    })

    await check('a host without a folder dialog gets no Open a folder… row, and Import stays', () => {
      const noBrowse = renderToStaticMarkup(
        <ProjectSourceMenu
          options={[]}
          selectedPath={null}
          defaultParent={null}
          onSelect={() => {}}
          onClone={noClone}
          onClose={() => {}}
        />,
      )
      assert.doesNotMatch(noBrowse, /Open a folder…/)
      assert.match(noBrowse, /Import from Git/)
      assert.match(noBrowse, /No projects yet\./, 'with nothing typed, nothing failed to match')
      assert.doesNotMatch(noBrowse, /No matching projects/)
    })

    await check('the list shows the projects used last, and the search reaches the rest', () => {
      const many = Array.from({ length: 12 }, (_, index) => ({ path: `/w/p${index}`, label: `p${index}` }))
      const list = renderToStaticMarkup(
        <ProjectSourceMenu
          options={many}
          selectedPath={null}
          defaultParent="/w"
          onSelect={() => {}}
          onClose={() => {}}
        />,
      )
      assert.match(list, /\/w\/p7</, 'the eighth is listed')
      assert.doesNotMatch(list, /\/w\/p8</, 'the ninth waits for a search')
    })

    // ── The stepped Git view, rendered for real inside the hosting Popover ──

    type Mounted = {
      unmount: () => void
      selections: string[]
      closes: () => number
      clones: Array<Record<string, unknown>>
    }
    const settle = () =>
      act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    const click = (el: Element | null | undefined) => {
      assert.ok(el, 'element to click exists')
      return act(async () => {
        el!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }
    const type = (input: HTMLInputElement, value: string) =>
      act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
        setter.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
    const buttonWithText = (root: ParentNode, text: string) =>
      [...root.querySelectorAll('button')].find((button) => (button.textContent ?? '').trim().startsWith(text))
    const surface = () => dom.window.document.querySelector('[role="menu"][aria-label="Project this agent runs in"]')

    const mount = async (
      cloneResult: () => Promise<
        { ok: true; path: string } | { ok: false; message: string; reason?: string; existingPath?: string }
      >,
    ): Promise<Mounted> => {
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      const selections: string[] = []
      const clones: Array<Record<string, unknown>> = []
      let closes = 0
      function Host() {
        const [open, setOpen] = React.useState(true)
        return (
          <Popover
            open={open}
            onOpenChange={setOpen}
            ariaLabel="Project this agent runs in"
            popupRole="menu"
            renderTrigger={({ ref, triggerProps, togglePopover }) => (
              <button ref={ref} type="button" onClick={togglePopover} {...triggerProps}>
                proj
              </button>
            )}
          >
            <ProjectSourceMenu
              options={[{ path: '/w/builddog', label: 'builddog' }]}
              selectedPath="/w/builddog"
              defaultParent="/w"
              onSelect={(path) => selections.push(path)}
              onBrowse={() => {}}
              onClone={(request) => {
                clones.push(request)
                return cloneResult() as Promise<ProjectCloneResult>
              }}
              onClose={() => {
                closes += 1
                setOpen(false)
              }}
            />
          </Popover>
        )
      }
      await act(async () => {
        root.render(<Host />)
      })
      await settle()
      return {
        unmount: () => {
          act(() => root.unmount())
          container.remove()
        },
        selections,
        closes: () => closes,
        clones,
      }
    }

    await check('opening the list puts the focus in its search field, once the surface shows', async () => {
      const { focusProjectSearch } = await import('./ProjectSourceMenu')
      const surface = dom.window.document.createElement('div')
      surface.innerHTML = '<input aria-label="Search projects"><button>builddog</button>'
      dom.window.document.body.appendChild(surface)
      const field = surface.querySelector('input')!
      // Still hidden while the popover measures it: the first focus lands nowhere.
      const realFocus = field.focus.bind(field)
      let tries = 0
      field.focus = () => {
        tries += 1
        if (tries > 1) realFocus()
      }
      focusProjectSearch(surface)
      assert.notEqual(dom.window.document.activeElement, field)
      await settle()
      assert.equal(dom.window.document.activeElement, field, 'the next frame puts it there')
      surface.remove()
    })

    await check('a search that finds nothing says so', async () => {
      const view = await mount(async () => ({ ok: false, message: 'unused' }))
      try {
        const search = surface()!.querySelector<HTMLInputElement>('[aria-label="Search projects"]')!
        await type(search, 'nothing-like-it')
        assert.match(surface()!.textContent ?? '', /No matching projects\./)
      } finally {
        view.unmount()
      }
    })

    await check('Enter takes the one project the search left, but not while an input method composes', async () => {
      const view = await mount(async () => ({ ok: false, message: 'unused' }))
      try {
        const search = surface()!.querySelector<HTMLInputElement>('[aria-label="Search projects"]')!
        await type(search, 'build')
        const press = (init: Record<string, unknown>) =>
          act(async () => {
            search.dispatchEvent(
              new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
            )
          })
        await press({ isComposing: true })
        assert.deepEqual(view.selections, [], 'the Enter that confirms composed text picks nothing')
        await press({})
        assert.deepEqual(view.selections, ['/w/builddog'])
      } finally {
        view.unmount()
      }
    })

    await check('Import from Git swaps the same surface to the repo step, and back preserves the search', async () => {
      const view = await mount(async () => ({ ok: false, message: 'unused' }))
      try {
        const search = surface()!.querySelector<HTMLInputElement>('[aria-label="Search projects"]')!
        await type(search, 'multi')
        await click(buttonWithText(surface()!, 'Import from Git'))
        await settle()
        assert.ok(surface(), 'still the one popover surface — no second dialog')
        const gitPage = surface()!.querySelector('[data-sliding-menu-page="project:git"]')
        assert.equal(gitPage?.getAttribute('data-active'), 'true', 'the menu slid to the Git page')
        assert.ok(gitPage!.querySelector('[aria-label="Repository URL"]'), 'the Git page shows the URL lane')
        assert.equal(
          surface()!.querySelector('[data-sliding-menu-page="root"]')?.hasAttribute('inert'),
          true,
          'the projects page is out of reach while it is away',
        )
        const text = surface()!.textContent ?? ''
        assert.doesNotMatch(text, /Your GitHub repositories|Settings → Git and issues/, 'no repository list')
        assert.doesNotMatch(text, /Bitbucket|Azure DevOps|Gitea/, 'no list of hosts under the field')
        const url = surface()!.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!
        await type(url, 'https://github.com/acme/repo')
        await click(surface()!.querySelector('button[aria-label="Back"]'))
        await settle()
        assert.equal(
          surface()!.querySelector('[data-sliding-menu-page="root"]')?.getAttribute('data-active'),
          'true',
          'back returns to the projects',
        )
        const searchAgain = surface()!.querySelector<HTMLInputElement>('[aria-label="Search projects"]')
        assert.equal(searchAgain!.value, 'multi', 'with the search preserved')
        await click(buttonWithText(surface()!, 'Import from Git'))
        await settle()
        assert.equal(
          surface()!.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!.value,
          'https://github.com/acme/repo',
          'and the Git step keeps its URL draft too',
        )
        assert.equal(view.closes(), 0, 'stepping never closes the selector')
      } finally {
        view.unmount()
      }
    })

    await check('a failed clone surfaces git’s error inline and leaves the selection untouched', async () => {
      const view = await mount(async () => ({ ok: false, message: 'fatal: repository not found' }))
      try {
        await click(buttonWithText(surface()!, 'Import from Git'))
        await settle()
        const url = surface()!.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!
        await type(url, 'https://github.com/acme/missing')
        assert.ok(buttonWithText(surface()!, 'w/'), 'the target parent is named on its Change… button')
        assert.equal(
          surface()!.querySelector<HTMLInputElement>('input[id$="-folder"]')!.value,
          'missing',
          'the folder name follows the repository',
        )
        await click(buttonWithText(surface()!, 'Clone'))
        await settle()
        assert.equal(view.clones.length, 1, 'the host was asked to clone')
        assert.equal(view.clones[0]?.branch, null, 'no branch asked for: the remote default')
        assert.equal(view.clones[0]?.parentDir, '/w')
        assert.equal(view.clones[0]?.folderName, 'missing')
        const alert = surface()!.querySelector('[role="alert"]')
        assert.equal(alert?.textContent, 'fatal: repository not found', 'git’s message, inline')
        assert.deepEqual(view.selections, [], 'nothing was selected')
        assert.equal(view.closes(), 0, 'and the selector stays open on the Git step')
      } finally {
        view.unmount()
      }
    })

    await check(
      'a clone that succeeds closes the selector; adoption is the host’s, so a closed selector loses nothing',
      async () => {
        let resolveClone: (value: { ok: true; path: string }) => void = () => {}
        const view = await mount(
          () =>
            new Promise((resolve) => {
              resolveClone = resolve
            }),
        )
        try {
          await click(buttonWithText(surface()!, 'Import from Git'))
          await settle()
          await type(
            surface()!.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!,
            'https://github.com/acme/repo',
          )
          await click(buttonWithText(surface()!, 'Clone'))
          assert.ok(buttonWithText(surface()!, 'Cloning…'), 'progress reads on the button')
          // The selector closes before the clone lands: Escape goes back a
          // page, then closes the menu.
          // The key is pressed on the page in view: the field that had focus is
          // disabled while the clone runs, so focus leaves it a frame later.
          const escape = async () => {
            await act(async () => {
              surface()!
                .querySelector('[data-sliding-menu-page][data-active="true"]')!
                .dispatchEvent(
                  new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
                )
            })
            await settle()
          }
          await escape()
          assert.equal(
            surface()?.querySelector('[data-sliding-menu-page="root"]')?.getAttribute('data-active'),
            'true',
            'Escape on the Git page goes back to the projects',
          )
          await escape()
          assert.equal(surface(), null, 'and again closes the selector')
          await act(async () => {
            resolveClone({ ok: true, path: '/w/repo' })
          })
          await settle()
          assert.deepEqual(view.selections, [], 'the menu does not select into a closed panel — the host adopted it')
          assert.equal(view.clones.length, 1)
        } finally {
          view.unmount()
        }
      },
    )

    const openGitStep = async () => {
      await click(buttonWithText(surface()!, 'Import from Git'))
      await settle()
      return surface()!.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!
    }

    await check(
      'a pasted page URL fills the branch and folder, with nothing under it restating the host; edits ride the request',
      async () => {
        const view = await mount(async () => ({ ok: false, message: 'unused' }))
        try {
          const url = await openGitStep()
          await type(url, 'https://gitlab.acme.dev/platform/backend/api/-/tree/develop')
          const text = surface()!.textContent ?? ''
          assert.doesNotMatch(text, /GitLab|gitlab\.acme\.dev/, 'the field says it already (owner ruling 2026-12-20)')
          const branch = surface()!.querySelector<HTMLInputElement>('input[id$="-branch"]')!
          const folder = surface()!.querySelector<HTMLInputElement>('input[id$="-folder"]')!
          assert.equal(branch.value, 'develop', 'the branch the page was on')
          assert.equal(folder.value, 'api')
          await type(folder, 'api-develop')
          await click(buttonWithText(surface()!, 'Clone'))
          await settle()
          assert.equal(view.clones[0]?.url, 'https://gitlab.acme.dev/platform/backend/api')
          assert.equal(view.clones[0]?.branch, 'develop')
          assert.equal(view.clones[0]?.folderName, 'api-develop', 'a typed folder name wins over the derived one')
        } finally {
          view.unmount()
        }
      },
    )

    await check('Enter in a field clones once there is something to clone', async () => {
      const view = await mount(async () => ({ ok: false, message: 'nope' }))
      try {
        const url = await openGitStep()
        const form = url.closest('form')!
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
        })
        assert.equal(view.clones.length, 0, 'an empty field clones nothing')
        await type(url, 'acme/widget')
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
        })
        await settle()
        assert.equal(view.clones[0]?.url, 'https://github.com/acme/widget')
        assert.equal(buttonWithText(surface()!, 'Clone')!.getAttribute('type'), 'submit')
      } finally {
        view.unmount()
      }
    })

    await check('a URL that does not parse says why once Clone is asked for, and Clone stays off', async () => {
      const view = await mount(async () => ({ ok: false, message: 'unused' }))
      try {
        const url = await openGitStep()
        await type(url, 'ftp://example.com/repo')
        assert.equal(url.getAttribute('aria-invalid'), null, 'typing is not yet wrong: it may be a search')
        await act(async () => {
          url.closest('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
        })
        assert.equal(url.getAttribute('aria-invalid'), 'true')
        assert.equal(view.clones.length, 0)
        assert.ok(buttonWithText(surface()!, 'Clone')!.disabled, 'nothing to clone')
      } finally {
        view.unmount()
      }
    })

    await check('a running clone shows its progress as a bar and in words, and can be cancelled quietly', async () => {
      let finish: (value: { ok: false; message: string; reason: string }) => void = () => {}
      const view = await mount(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      try {
        await type(await openGitStep(), 'acme/widget')
        await click(buttonWithText(surface()!, 'Clone'))
        const cloneId = view.clones[0]?.cloneId as string
        assert.ok(cloneId, 'the request is named for its progress and its cancel')
        await act(async () => {
          for (const listener of progressListeners) {
            listener({ cloneId: 'someone-else', stage: 'checkout', percent: 99, detail: null })
            listener({ cloneId, stage: 'receiving', percent: 45, detail: '12.30 MiB | 5.00 MiB/s' })
          }
        })
        assert.match(
          surface()!.textContent ?? '',
          /Receiving objects · 12\.30 MiB \| 5\.00 MiB\/s/,
          'its own progress, not another clone’s',
        )
        assert.equal(
          surface()!.querySelector('[role="meter"]')?.getAttribute('aria-valuenow'),
          '41',
          'the bar shows how far the whole clone is, not the stage alone',
        )
        await click(buttonWithText(surface()!, 'Cancel'))
        assert.deepEqual(cancelled, [cloneId], 'cancel names the clone')
        await act(async () => {
          finish({ ok: false, message: 'Clone cancelled.', reason: 'cancelled' })
        })
        await settle()
        assert.equal(surface()!.querySelector('[role="alert"]'), null, 'a cancel is not an error')
        assert.ok(!buttonWithText(surface()!, 'Clone')!.disabled, 'and Clone is offered again')
        assert.equal(view.closes(), 0)
      } finally {
        view.unmount()
      }
    })

    await check('a folder that is already this clone offers to open it instead', async () => {
      const view = await mount(async () => ({
        ok: false,
        reason: 'exists',
        existingPath: '/w/widget',
        message: 'widget is already a clone of acme/widget.',
      }))
      try {
        await type(await openGitStep(), 'acme/widget')
        await click(buttonWithText(surface()!, 'Clone'))
        await settle()
        await click(buttonWithText(surface()!, 'Open it'))
        await settle()
        assert.deepEqual(view.selections, ['/w/widget'], 'the existing clone is the project')
        assert.equal(view.closes(), 1)
      } finally {
        view.unmount()
      }
    })

    await check(
      'a cold start with no parent to clone beside says what to do rather than "open a project first"',
      async () => {
        const cold = renderToStaticMarkup(
          <ProjectSourceMenu
            options={[]}
            selectedPath={null}
            defaultParent={null}
            onSelect={() => {}}
            onClone={noClone}
            onClose={() => {}}
          />,
        )
        assert.doesNotMatch(cold, /Open a project first/)
      },
    )

    if (failures > 0) {
      console.error(`ProjectSourceMenu.test.tsx: ${failures} failing`)
      process.exit(1)
    }
    console.log('ProjectSourceMenu.test.tsx: ok')
  }

  const suiteRun = main()

  await suiteRun
})
