// The panel of the extension that the screen walk installs (../screens/pane.mjs).
// It draws its own page in a frame, so it needs neither a worker nor the SDK.

export function mount(root, studio) {
  const view = root.ownerDocument.createElement('div')
  view.style.padding = '16px'
  const title = root.ownerDocument.createElement('h2')
  title.className = 'se-heading'
  title.textContent = 'Token count'
  const text = root.ownerDocument.createElement('p')
  text.className = 'se-muted'
  text.textContent = 'src/lexer.ts has 84 tokens.'
  view.append(title, text)
  root.append(view)
  studio.ready()
  return () => view.remove()
}
