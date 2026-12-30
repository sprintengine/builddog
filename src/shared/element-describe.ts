// Which element a person clicked, in the words an agent finds it by in the
// code: a short selector, the attributes that name it and the words it shows. The browser pane's picker (`preload/browser-guest.ts`)
// and a comment on a visual in a chat (`agentChat/visualPick.ts`) say it alike.
// It imports nothing, since it is loaded into every page that the browser pane
// shows. How a quote writes these down is `element-quote.ts`.

// The attributes that say which element was picked, for the agent that goes
// looking for it in the code. Not `value` or `style`: a field's value can be
// what the person typed, and inline styles are noise next to the classes.
// They are in the order that an agent searches by: the ones a person names an
// element with first, then where it points.
export const ELEMENT_ATTRIBUTES = [
  'id',
  'data-testid',
  'data-test-id',
  'data-test',
  'data-cy',
  'data-qa',
  'class',
  'name',
  'type',
  'role',
  'aria-label',
  'title',
  'alt',
  'placeholder',
  'for',
  'href',
  'src',
] as const

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&')
}

/** A value inside a selector's quotation marks. */
const quoted = (value: string): string => value.replace(/["\\]/g, '\\$&')

/**
 * A stable selector: an id, a test id, a name, else a short nth-of-type path.
 * The path stops at `root`, for a drawing that sits in a larger document.
 */
export function selectorFor(element: Element, root: Element = element.ownerDocument.documentElement): string {
  if (element.id) return `#${cssEscape(element.id)}`
  const testId = element.getAttribute('data-testid')
  if (testId) return `[data-testid="${quoted(testId)}"]`
  const name = element.getAttribute('name')
  if (name && element.tagName !== 'META') return `${element.tagName.toLowerCase()}[name="${quoted(name)}"]`
  const parts: string[] = []
  let node: Element | null = element
  while (node && node !== root && parts.length < 8) {
    const tag = node.tagName.toLowerCase()
    const parent: Element | null = node.parentElement
    if (!parent) {
      parts.unshift(tag)
      break
    }
    const siblings = Array.from(parent.children).filter((child) => child.tagName === node!.tagName)
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag)
    if (parent.id) {
      parts.unshift(`#${cssEscape(parent.id)}`)
      break
    }
    node = parent
  }
  return parts.join(' > ')
}

/** The element's telling attributes, by name. */
export function attributesOf(element: Element): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const key of ELEMENT_ATTRIBUTES) {
    const value = element.getAttribute(key)
    if (value) attributes[key] = value.replace(/\s+/g, ' ').trim().slice(0, 200)
  }
  return attributes
}

/** The words the element shows, not the text of whatever it hides. */
export function visibleTextOf(element: Element): string {
  let shown = 'innerText' in element && typeof element.innerText === 'string' ? element.innerText : null
  if (shown === null) {
    // A drawing has no `innerText`, and its text holds its own stylesheet's.
    const copy = element.cloneNode(true) as Element
    copy.querySelectorAll('style, script').forEach((unseen) => unseen.remove())
    shown = copy.textContent
  }
  return (shown ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
}
