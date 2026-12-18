// The worker: it owns the notes panel, a short list of notes for each
// workspace. The panel is data: a layout made of BuildDog's components, a
// shared model for each workspace that every viewer sees, and a view for each
// viewer, which holds the note that it is writing. Every BuildDog client
// draws it with its own controls, and none of this code runs in a client. A
// press is a named action, which reaches a handler here and is answered:
// applied when the handler returns, or refused with a sentence that the
// viewer shows.
//
// The worker loads as written, with its types stripped, so the layout is
// made with the builders.

import {
  action,
  bind,
  Button,
  call,
  definePanel,
  each,
  EmptyState,
  IconButton,
  RelativeTime,
  Row,
  Stack,
  Text,
  Textarea,
} from '@builddog/extension-sdk/surfaces'
import { getModuleStorage, type MainHost } from '@builddog/extension-sdk'

export type Note = { id: string; text: string; at: number }
export type NotesModel = { notes: Note[]; count: number }

/** The longest note, in characters. */
export const MAX_NOTE = 1000
/** The most notes a workspace keeps: past it, the oldest goes. A list in a model is capped, since it is sent whole. */
export const MAX_NOTES = 100

/** The model for these notes, newest first, with the count that the layout reads. */
export function notesModel(notes: Note[]): NotesModel {
  return { notes, count: notes.length }
}

const layout = Stack({
  gap: 'md',
  children: [
    // What the viewer types is its own, at /view/draft, until it presses Add.
    Textarea({
      label: 'New note',
      value: bind('/view/draft'),
      rows: 3,
      maxLength: MAX_NOTE,
      checks: [{ condition: call('required', { value: bind('/view/draft') }), message: 'A note needs some words.' }],
    }),
    Row({
      justify: 'end',
      children: [Button({ text: 'Add', onPress: action('note.add', { context: { text: bind('/view/draft') } }) })],
    }),
    EmptyState({ title: 'No notes yet', icon: 'notes', visible: call('equals', { a: bind('/count'), b: 0 }) }),
    Stack({
      gap: 'sm',
      children: each(
        '/notes',
        'id',
        Row({
          gap: 'sm',
          align: 'start',
          justify: 'between',
          children: [
            Stack({
              gap: 'xs',
              children: [Text({ text: bind('text') }), RelativeTime({ at: bind('at'), muted: true })],
            }),
            IconButton({
              icon: 'delete',
              label: call('formatString', { value: 'Delete ${text}' }),
              onPress: action('note.delete', { context: { id: bind('id') } }),
            }),
          ],
        }),
      ),
    }),
  ],
})

export function activate(studio: MainHost): void {
  // A BuildDog that cannot serve a surface panel yet would throw at registerPanels, so the worker asks
  // first. One that can always has storage, so the worker need not ask about that.
  if (!studio.supports('surface-panels')) return
  const storage = getModuleStorage(studio)
  // The global store, under a key that names the workspace (permission `storage:own`).
  const keyOf = (workspaceId: string | null) => `notes.${workspaceId ?? 'none'}`
  let made = 0

  const notes = definePanel<NotesModel>({
    id: 'notes',
    layout,
    // Read when the first viewer of a workspace opens the panel. A failed read throws rather than
    // start an empty list, which the next save would keep.
    async load(workspaceId) {
      const stored = await storage.get({ key: keyOf(workspaceId) })
      if (!stored.ok) throw new Error(stored.message)
      return stored.found ? notesModel((stored.value as NotesModel).notes) : notesModel([])
    },
    actions: {
      'note.add': async ({ context, model, view, workspaceId, edit }) => {
        // The handler checks again what the layout checked, since the worker trusts nothing that a client sends.
        const text = String(context.text ?? '').trim()
        if (!text) return edit.refuse('A note needs some words.')
        if (text.length > MAX_NOTE) return edit.refuse(`A note holds at most ${MAX_NOTE} characters.`)
        const note = { id: `n${Date.now().toString(36)}${(made += 1)}`, text, at: Date.now() }
        model.replace(notesModel([note, ...model.read().notes].slice(0, MAX_NOTES)))
        // Removing the draft empties the box for the next note, and the worker holds nothing of what is typed.
        view.remove('/view/draft')
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'note.delete': async ({ context, model, workspaceId }) => {
        model.replace(notesModel(model.read().notes.filter((note) => note.id !== context.id)))
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
    },
  })

  studio.registerPanels([notes])
}
