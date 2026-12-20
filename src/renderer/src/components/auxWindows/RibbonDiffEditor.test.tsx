// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RIBBON_CLASSES } from './ribbonDiffModel'
import { RibbonDiffEditor, type RibbonDiffEditorHandle } from './RibbonDiffEditor'

// Monaco needs a canvas and workers, so the two editors and the hidden diff
// editor are stand-ins. Each editor is a text whose lines are all LINE pixels
// tall, which fires its scroll event synchronously, as Monaco's does. The
// diff is whatever the test says Monaco computed.

const LINE = 20

type Listener<T> = (event: T) => void
function emitter<T>() {
  const listeners = new Set<Listener<T>>()
  return {
    event: (listener: Listener<T>) => {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    },
    fire: (value: T) => [...listeners].forEach((listener) => listener(value)),
  }
}

type ScrollEvent = { scrollTop: number; scrollLeft: number; scrollTopChanged: boolean; scrollLeftChanged: boolean }

const log: string[] = []

function fakeEditor(name: string, text: string, options: Record<string, unknown>) {
  const scroll = emitter<ScrollEvent>()
  const contentSize = emitter<{ contentHeightChanged: boolean }>()
  const disposed = emitter<void>()
  const model = {
    text,
    getLineCount: () => model.text.split('\n').length,
    dispose: () => log.push(`${name} model disposed`),
  }
  const editor = {
    name,
    options: { ...options },
    top: 0,
    left: 0,
    decorations: [] as Array<{ range: { startLineNumber: number }; options: Record<string, unknown> }>,
    getModel: () => model,
    getTopForLineNumber: (line: number) => (line - 1) * LINE,
    getBottomForLineNumber: (line: number) => line * LINE,
    getScrollTop: () => editor.top,
    setScrollTop(value: number) {
      if (value === editor.top) return
      editor.top = value
      scroll.fire({ scrollTop: value, scrollLeft: editor.left, scrollTopChanged: true, scrollLeftChanged: false })
    },
    setScrollLeft(value: number) {
      editor.left = value
    },
    onDidScrollChange: scroll.event,
    onDidContentSizeChange: contentSize.event,
    fireContentSize: contentSize.fire,
    getRawOptions: () => editor.options,
    onDidLayoutChange: emitter<void>().event,
    onDidDispose: disposed.event,
    updateOptions(next: Record<string, unknown>) {
      Object.assign(editor.options, next)
    },
    createDecorationsCollection() {
      return {
        set: (list: typeof editor.decorations) => {
          editor.decorations = list
        },
        clear: () => {
          editor.decorations = []
        },
      }
    },
    dispose() {
      disposed.fire()
    },
  }
  return editor
}
type FakeEditor = ReturnType<typeof fakeEditor>

const fake = {
  editors: [] as FakeEditor[],
  lineChanges: [] as unknown[],
  engine: null as null | {
    options: Record<string, unknown>
    models: unknown
    fireUpdate(): void
  },
}

const monaco = {
  Range: class {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
  editor: {
    remeasureFonts() {},
    createDiffEditor(_element: HTMLElement, options: Record<string, unknown>) {
      const update = emitter<void>()
      const engine = {
        options: { ...options },
        models: null as unknown,
        setModel(models: unknown) {
          engine.models = models
          if (models === null) log.push('engine let go of the models')
        },
        getLineChanges: () => fake.lineChanges,
        onDidUpdateDiff: update.event,
        updateOptions(next: Record<string, unknown>) {
          Object.assign(engine.options, next)
        },
        dispose: () => log.push('engine disposed'),
        fireUpdate: () => update.fire(),
      }
      fake.engine = engine
      return engine
    },
  },
}

vi.mock('../editor/MonacoEditor', async () => {
  const { useEffect, useRef } = await import('react')
  function MonacoEditor(props: {
    value: string
    options: Record<string, unknown>
    onMount: (editor: unknown, monaco: unknown) => void
  }) {
    const editorRef = useRef<FakeEditor | null>(null)
    useEffect(() => {
      const editor = fakeEditor(fake.editors.length === 0 ? 'original' : 'modified', props.value, props.options)
      editorRef.current = editor
      fake.editors.push(editor)
      props.onMount(editor, monaco)
      return () => editor.dispose()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    useEffect(() => {
      editorRef.current?.updateOptions(props.options)
    }, [props.options])
    return null
  }
  return { MonacoEditor }
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  log.length = 0
  fake.editors = []
  fake.engine = null
  // Original lines 3 and 4 became modified lines 3 to 6, and one line was
  // added after original line 10.
  fake.lineChanges = [
    {
      originalStartLineNumber: 3,
      originalEndLineNumber: 4,
      modifiedStartLineNumber: 3,
      modifiedEndLineNumber: 6,
      charChanges: [
        {
          originalStartLineNumber: 3,
          originalStartColumn: 5,
          originalEndLineNumber: 3,
          originalEndColumn: 9,
          modifiedStartLineNumber: 3,
          modifiedStartColumn: 5,
          modifiedEndLineNumber: 3,
          modifiedEndColumn: 12,
        },
      ],
    },
    { originalStartLineNumber: 10, originalEndLineNumber: 0, modifiedStartLineNumber: 13, modifiedEndLineNumber: 13 },
  ]
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const text = (lines: number) => Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')

function mount(props: Partial<React.ComponentProps<typeof RibbonDiffEditor>> = {}) {
  const onMount = vi.fn<(handle: RibbonDiffEditorHandle) => void>()
  act(() =>
    root.render(
      <RibbonDiffEditor original={text(40)} modified={text(43)} language="typescript" onMount={onMount} {...props} />,
    ),
  )
  const gutter = container.querySelector('svg') as SVGSVGElement
  Object.defineProperty(gutter, 'clientWidth', { value: 34 })
  Object.defineProperty(gutter, 'clientHeight', { value: 400 })
  const [original, modified] = fake.editors
  return { onMount, gutter, original, modified }
}

describe('RibbonDiffEditor', () => {
  it('hands the viewer a handle on both editors once they have mounted', () => {
    const { onMount, original, modified } = mount()
    expect(onMount).toHaveBeenCalledTimes(1)
    const handle = onMount.mock.calls[0][0]
    expect(handle.getOriginalEditor()).toBe(original)
    expect(handle.getModifiedEditor()).toBe(modified)
    expect(fake.engine?.models).toEqual({ original: original.getModel(), modified: modified.getModel() })
  })

  it('reads the diff into blocks, decorates both sides and draws a ribbon for each change', () => {
    const { onMount, gutter, original, modified } = mount()
    const handle = onMount.mock.calls[0][0]
    let blocksWhenTold = -1
    handle.onDidUpdateDiff(() => {
      blocksWhenTold = handle.getBlocks().length
    })
    act(() => fake.engine!.fireUpdate())

    expect(blocksWhenTold).toBe(2)
    expect(handle.getLineChanges()).toBe(fake.lineChanges)
    expect(original.decorations.map((d) => d.options.className ?? d.options.inlineClassName)).toEqual([
      RIBBON_CLASSES.removedLine,
      RIBBON_CLASSES.removedWord,
    ])
    expect(modified.decorations.map((d) => d.options.className ?? d.options.inlineClassName)).toEqual([
      RIBBON_CLASSES.addedLine,
      RIBBON_CLASSES.addedWord,
      RIBBON_CLASSES.addedLine,
    ])
    const paths = [...gutter.querySelectorAll('path')]
    expect(paths.map((path) => path.getAttribute('class'))).toEqual([
      'ribbon-diff-ribbon ribbon-diff-ribbon-changed',
      'ribbon-diff-ribbon ribbon-diff-ribbon-added',
    ])
    expect(paths[0].getAttribute('fill')).toMatch(/^url\(#ribbon-diff-.+-fill\)$/)
    expect(paths[0].getAttribute('d')).toBe('M0 40 C17 40 17 40 34 40 L34 120 C17 120 17 80 0 80 Z')
  })

  it('scrolls the other side level and moves the ribbons with both', () => {
    const { gutter, original, modified } = mount()
    act(() => fake.engine!.fireUpdate())
    // Original line 12 is modified line 15: two lines longer, then one more.
    act(() => original.setScrollTop(11 * LINE))
    expect(modified.top).toBe(14 * LINE)
    // Halfway down the modified side's four changed lines is halfway down the original's two.
    act(() => modified.setScrollTop(4 * LINE))
    expect(original.top).toBe(3 * LINE)
    const [first] = [...gutter.querySelectorAll('path')]
    expect(first.getAttribute('d')).toBe('M0 -20 C17 -20 17 -40 34 -40 L34 40 C17 40 17 20 0 20 Z')
  })

  it('draws a gap line once over the side that has no lines in a change', () => {
    const { original } = mount()
    act(() => fake.engine!.fireUpdate())
    const [originalGaps, modifiedGaps] = [...container.querySelectorAll('.ribbon-diff-gaps')]
    // One line was added after original line 10: one line, on the original side only.
    expect([...originalGaps.children].map((line) => [line.className, (line as HTMLElement).style.top])).toEqual([
      ['ribbon-diff-gap ribbon-diff-gap-added', '200px'],
    ])
    expect(modifiedGaps.children).toHaveLength(0)
    expect(original.decorations.map((d) => d.options.className)).not.toContain('ribbon-diff-gap')
    act(() => original.setScrollTop(50))
    expect((originalGaps.children[0] as HTMLElement).style.top).toBe('150px')
  })

  it('levels the panes again only when the content has grown or shrunk', () => {
    const { original, modified } = mount()
    act(() => fake.engine!.fireUpdate())
    act(() => original.setScrollTop(11 * LINE))
    modified.top = 0
    act(() => modified.fireContentSize({ contentHeightChanged: false }))
    expect(modified.top).toBe(0)
    act(() => modified.fireContentSize({ contentHeightChanged: true }))
    // The original led last, so it stays put and the modified side follows.
    expect(original.top).toBe(11 * LINE)
    expect(modified.top).toBe(14 * LINE)
  })

  it('passes the live options to the side that each one belongs to', () => {
    const { original, modified } = mount({
      options: { wordWrap: 'on', ignoreTrimWhitespace: false, glyphMargin: true },
    })
    expect(original.options.wordWrap).toBe('on')
    expect(modified.options.wordWrap).toBe('on')
    expect(original.options.glyphMargin).toBe(false)
    expect(modified.options.glyphMargin).toBe(true)
    expect(fake.engine?.options.ignoreTrimWhitespace).toBe(false)

    act(() =>
      root.render(
        <RibbonDiffEditor
          original={text(40)}
          modified={text(43)}
          options={{ wordWrap: 'off', ignoreTrimWhitespace: true }}
        />,
      ),
    )
    expect(modified.options.wordWrap).toBe('off')
    expect(fake.engine?.options.ignoreTrimWhitespace).toBe(true)
  })

  it('lets the diff go before the models that it holds are disposed', () => {
    const { onMount } = mount()
    const disposed = vi.fn()
    onMount.mock.calls[0][0].onDidDispose(disposed)
    act(() => root.unmount())
    vi.runAllTimers()
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(log.indexOf('engine let go of the models')).toBeGreaterThanOrEqual(0)
    expect(log.indexOf('engine let go of the models')).toBeLessThan(log.indexOf('original model disposed'))
    expect(log.indexOf('engine let go of the models')).toBeLessThan(log.indexOf('modified model disposed'))
    // afterEach unmounts again; give it a fresh root to do that with.
    root = createRoot(container)
  })
})
