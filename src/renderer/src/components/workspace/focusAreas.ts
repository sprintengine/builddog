// The window's three areas that F6 moves the keyboard between: the sidebar,
// the chat (with New chat or a door when one covers it), and the pane, in that
// order and wrapping round. Each area's root carries `data-focus-area`, and an
// area that is not shown (a collapsed sidebar, a closed pane) is skipped, as
// is one that something else covers (the chat under a maximised pane), which
// its root says with `data-focus-area-covered`.

export const FOCUS_AREA_ATTRIBUTE = 'data-focus-area'
export const FOCUS_AREA_COVERED_ATTRIBUTE = 'data-focus-area-covered'

export type FocusArea = 'sidebar' | 'chat' | 'pane'

const AREA_ORDER: readonly FocusArea[] = ['sidebar', 'chat', 'pane']

// Where the keyboard lands in each area, in the order that each is tried: the
// thing a person goes there for, then the first control that takes focus.
const NATURAL_TARGETS: Readonly<Record<FocusArea, readonly string[]>> = {
  // The tree's own tab stop (the row that the arrows last left), the chat in
  // front, then the first row.
  sidebar: [
    '[data-workspace-tree] [role="treeitem"][tabindex="0"]',
    '[data-workspace-tree] [role="treeitem"][aria-current="true"]',
    '[data-workspace-tree] [role="treeitem"]',
  ],
  // New chat's message box when it is open, then the chat's, then a terminal
  // agent's terminal.
  chat: [
    '[data-new-chat-door] [data-composer-field] [contenteditable="true"]',
    '[data-new-chat-door] textarea[data-composer-field]',
    '[data-chat-pane] [data-composer-field] [contenteditable="true"]',
    '[data-chat-pane] textarea[data-composer-field]',
    '.xterm-helper-textarea',
  ],
  // What the tab in front holds: a terminal, the code editor, then anything
  // in its body, and failing that the tab itself.
  pane: [
    '.xterm-helper-textarea',
    '.monaco-editor textarea',
    '[data-pane-body] [contenteditable="true"]',
    '[data-pane-body] input, [data-pane-body] textarea, [data-pane-body] button, [data-pane-body] [tabindex="0"]',
    '[role="tab"][aria-selected="true"]',
  ],
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/** Whether a person can see the element and reach it with the keyboard. */
function shown(element: Element): boolean {
  if (element.closest('[inert], [aria-hidden="true"]')) return false
  const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility
  return check?.call(element, { visibilityProperty: true }) !== false
}

function areaOf(element: Element | null): FocusArea | null {
  const area = element?.closest(`[${FOCUS_AREA_ATTRIBUTE}]`)?.getAttribute(FOCUS_AREA_ATTRIBUTE)
  return AREA_ORDER.includes(area as FocusArea) ? (area as FocusArea) : null
}

/** Where the keyboard goes in one area, or null when nothing in it is shown. */
function naturalTarget(area: FocusArea, root: ParentNode): HTMLElement | null {
  const roots = Array.from(root.querySelectorAll<HTMLElement>(`[${FOCUS_AREA_ATTRIBUTE}="${area}"]`)).filter(
    (areaRoot) => !areaRoot.hasAttribute(FOCUS_AREA_COVERED_ATTRIBUTE) && shown(areaRoot),
  )
  for (const areaRoot of roots) {
    for (const selector of [...NATURAL_TARGETS[area], FOCUSABLE]) {
      const target = Array.from(areaRoot.querySelectorAll<HTMLElement>(selector)).find(shown)
      if (target) return target
    }
    // A door's own page takes focus on itself (`tabindex="-1"`).
    const page = areaRoot.querySelector<HTMLElement>('[tabindex="-1"]')
    if (page && shown(page)) return page
  }
  return null
}

/**
 * Move the keyboard to the next area (`step` 1) or the previous one (-1),
 * skipping any area that is not shown. From outside every area, the next is
 * the first and the previous is the last. Whether focus moved.
 */
export function moveFocusToAdjacentArea(step: 1 | -1, root: Document = document): boolean {
  const current = areaOf(root.activeElement)
  const from = current === null ? (step === 1 ? -1 : AREA_ORDER.length) : AREA_ORDER.indexOf(current)
  for (let offset = 1; offset <= AREA_ORDER.length; offset += 1) {
    const index = (((from + step * offset) % AREA_ORDER.length) + AREA_ORDER.length) % AREA_ORDER.length
    const area = AREA_ORDER[index]
    if (area === current) return false
    const target = naturalTarget(area, root)
    if (!target) continue
    target.focus()
    return root.activeElement === target
  }
  return false
}
