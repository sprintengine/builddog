import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'

// Each line runs the way its own words do: a line in Hebrew, Arabic or Persian
// from the right, one in English under it from the left. Code always runs from
// the left.
const OWN = Decoration.line({ attributes: { dir: 'auto' } })
const CODE = Decoration.line({ attributes: { dir: 'ltr' } })

function lineDirections(view: EditorView): DecorationSet {
  const { state } = view
  const builder = new RangeSetBuilder<Decoration>()
  let drawn = -1
  for (const { from, to } of view.visibleRanges) {
    const code: { from: number; to: number }[] = []
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'FencedCode' && node.name !== 'CodeBlock') return
        code.push({ from: node.from, to: node.to })
        return false
      },
    })
    for (let line = state.doc.lineAt(from); ; line = state.doc.line(line.number + 1)) {
      if (line.from > drawn) {
        const inCode = code.some((block) => block.from <= line.to && block.to >= line.from)
        builder.add(line.from, line.from, inCode ? CODE : OWN)
        drawn = line.from
      }
      if (line.to >= to || line.number === state.doc.lines) break
    }
  }
  return builder.finish()
}

export const composerLineDirection: Extension = [
  EditorView.perLineTextDirection.of(true),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = lineDirections(view)
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state))
          this.decorations = lineDirections(update.view)
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
]
