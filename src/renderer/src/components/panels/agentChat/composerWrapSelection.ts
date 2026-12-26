import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

const CLOSES: Record<string, string> = {
  '`': '`',
  '"': '"',
  "'": "'",
  '(': ')',
  '[': ']',
  '{': '}',
  '*': '*',
  _: '_',
  '~': '~',
}

/**
 * A quote, a bracket or a markdown mark typed over selected words goes around
 * them, where it used to replace them. The words stay selected, so typing `*`
 * twice makes them bold. With nothing selected the character is typed alone: a
 * message box that closes a quote by itself gets in the way of plain writing.
 */
export const wrapSelection = EditorView.inputHandler.of((view, from, to, text) => {
  const close = CLOSES[text]
  const { state } = view
  const { main } = state.selection
  // An input method's own text replaces what it composes over, and a change that is not of the selection is not typing over it.
  if (!close || view.composing || state.readOnly || main.empty || from !== main.from || to !== main.to) return false
  view.dispatch(
    state.update(
      state.changeByRange((range) =>
        range.empty
          ? { changes: { from: range.from, insert: text }, range: EditorSelection.cursor(range.from + text.length) }
          : {
              changes: [
                { from: range.from, insert: text },
                { from: range.to, insert: close },
              ],
              range: EditorSelection.range(range.anchor + text.length, range.head + text.length),
            },
      ),
      { userEvent: 'input.type', scrollIntoView: true },
    ),
  )
  return true
})
