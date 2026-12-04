import React from 'react'

/**
 * Which chip gets focus when a focused chip goes away: `lost` matches the chip
 * that had it, and `next` lists where focus goes in order, the first one on
 * the page taking it.
 */
export type FocusSuccession = { lost: string; next: readonly string[] }

/**
 * Hands focus on when the chip that had it goes away.
 *
 * A menu closes by focusing the chip that opened it, so a choice that removes
 * that chip (leaving a container takes the cube away, and "Don't use a
 * knowledge base" takes the knowledge chip away) dropped focus to the page.
 * After each render, when the element that last took focus inside `root`
 * matched a `lost` selector, is no longer on the page, and nothing else has
 * focus, the first of its `next` selectors that is on the page takes focus.
 * That holds whatever removed the chip, since focus on nothing helps no one.
 *
 * It never takes focus from anything: a person who has moved on, by Tab or by
 * a click, has focus somewhere else, or blurred the chip while it was still on
 * the page, and both clear the record. So it covers a chip that goes while it
 * still has focus: one that goes while the window is in the background is
 * left as before.
 *
 * `rules` is read as it is at each render; it should be a module constant.
 */
export function useFocusSuccessor(
  rootRef: React.RefObject<HTMLElement | null>,
  rules: readonly FocusSuccession[],
): void {
  // The chip that had focus last, with the rule that matched it.
  const last = React.useRef<{ element: HTMLElement; rule: FocusSuccession } | null>(null)

  React.useEffect(() => {
    const doc = rootRef.current?.ownerDocument
    if (!doc) return
    const onFocusIn = (event: FocusEvent) => {
      const root = rootRef.current
      const target = event.target
      const element = target instanceof doc.defaultView!.HTMLElement ? target : null
      const rule = element && root?.contains(element) ? rules.find((entry) => element.matches(entry.lost)) : undefined
      last.current = element && rule ? { element, rule } : null
    }
    // A blur to nothing, with the chip still on the page, is a click away from
    // it. Its removal may blur it too, so the record is dropped only once the
    // removal would have happened.
    const onFocusOut = (event: FocusEvent) => {
      const element = event.target
      queueMicrotask(() => {
        if (last.current?.element === element && last.current.element.isConnected) last.current = null
      })
    }
    doc.addEventListener('focusin', onFocusIn, true)
    doc.addEventListener('focusout', onFocusOut, true)
    return () => {
      doc.removeEventListener('focusin', onFocusIn, true)
      doc.removeEventListener('focusout', onFocusOut, true)
    }
  }, [rootRef, rules])

  React.useLayoutEffect(() => {
    const record = last.current
    const root = rootRef.current
    if (!record || !root || record.element.isConnected) return
    last.current = null
    const active = root.ownerDocument.activeElement
    if (active !== null && active !== root.ownerDocument.body) return
    for (const selector of record.rule.next) {
      const next = root.querySelector<HTMLElement>(selector)
      if (next) {
        next.focus()
        return
      }
    }
  })
}
