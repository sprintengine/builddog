import type { EditorContent, EditorDocumentModel } from './extension-editor-session'

/** An in-memory document model, for tests that drive a session without a window's shared buffers. */
export function createLocalDocumentModel(): EditorDocumentModel {
  let content: EditorContent | undefined
  let baseline: EditorContent | undefined
  let dirty = false
  const listeners = new Set<() => void>()
  return {
    get: () => content,
    set(next, origin) {
      content = next
      if (origin === 'frame') dirty = true
      for (const listener of [...listeners]) listener()
    },
    dirty: () => dirty,
    markClean() {
      dirty = false
    },
    baseline: () => baseline,
    setBaseline(next) {
      baseline = next
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
