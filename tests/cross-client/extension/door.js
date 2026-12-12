// The gate extension's door: a page of its own, drawn in a frame. The gate
// builds its document and calls through it as each client (extensions.ts).

export function mount(root, studio) {
  root.textContent = 'Gate door'
  studio.ready()
}
