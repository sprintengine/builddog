// The door of the extension that the screen walk installs (../screens/pages.mjs).
// It draws a page of its own in a frame, so it needs neither a worker nor the SDK.

export function mount(root, studio) {
  const view = root.ownerDocument.createElement('div')
  view.style.padding = '16px'
  const title = root.ownerDocument.createElement('h2')
  title.className = 'se-heading'
  title.textContent = 'Token overview'
  const text = root.ownerDocument.createElement('p')
  text.className = 'se-muted'
  text.textContent = '2 files have 109 tokens.'
  view.append(title, text)
  root.append(view)
  studio.ready()
  return () => view.remove()
}
