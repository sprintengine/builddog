// The small vocabulary that the screens are written in: tap, hold, type, and
// see. Each step waits for what it needs, so a screen fails with the step that
// did not happen and never with a picture of the wrong thing.

const STEP_MS = 15_000

const quoted = (words) => (words instanceof RegExp ? String(words) : `"${words}"`)
/** A row's name holds all that it says, so a name is matched by its start unless a pattern is given. */
const startsWith = (name) => (name instanceof RegExp ? name : new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))

export function makePhone(page) {
  page.setDefaultTimeout(STEP_MS)

  /**
   * The first of these that a finger could reach. A row that is measured before
   * it is laid out is on the page twice, once where nobody sees it.
   */
  async function reachable(locator, step) {
    for (const until = performance.now() + STEP_MS; performance.now() < until; await page.waitForTimeout(150)) {
      for (const each of await locator.filter({ visible: true }).all()) {
        const point = await each
          .evaluate((element) => {
            const { left, top, width, height } = element.getBoundingClientRect()
            const [x, y] = [left + width / 2, top + height / 2]
            const there = document.elementFromPoint(x, y)
            return there && (element.contains(there) || there.contains(element)) ? { x, y } : null
          })
          .catch(() => null)
        if (point) return { each, point }
      }
    }
    throw new Error(`could not ${step}`)
  }

  const control = (name) =>
    ['button', 'radio', 'tab', 'switch', 'menuitem', 'link']
      .map((role) => page.getByRole(role, { name: startsWith(name) }))
      .reduce((any, each) => any.or(each))

  return {
    /** Waits for words, or for a control's or a field's name, to be on the screen. */
    async sees(words) {
      const there = page.getByText(words).or(page.getByLabel(words)).or(page.getByPlaceholder(words))
      await there
        .filter({ visible: true })
        .first()
        .waitFor()
        .catch(() => {
          throw new Error(`never saw ${quoted(words)}`)
        })
      await page.waitForTimeout(300)
    },

    async tap(name) {
      const { point } = await reachable(control(name), `tap ${quoted(name)}`)
      await page.mouse.click(point.x, point.y)
      await page.waitForTimeout(500)
    },

    /** The middle of the screen, for what is inside a frame or a picture and has no name out here. */
    async tapMiddle() {
      const { width, height } = page.viewportSize()
      await page.mouse.click(width / 2, height / 2)
      await page.waitForTimeout(500)
    },

    /** The chat's last picture, scrolled to where it can be reached. */
    async tapPicture() {
      await page.locator('[aria-label] img[draggable=false]').last().scrollIntoViewIfNeeded()
      await page.waitForTimeout(500)
      await page.locator('[aria-label] img[draggable=false]').last().click({ force: true })
      await page.waitForTimeout(500)
    },

    async hold(name) {
      const { point } = await reachable(control(name), `hold ${quoted(name)}`)
      await page.mouse.click(point.x, point.y, { delay: 900 })
      await page.waitForTimeout(500)
    },

    async type(field, text) {
      const { each } = await reachable(page.getByRole('textbox', { name: startsWith(field) }), `type in ${quoted(field)}`)
      await each.fill(text)
      // Filling says nothing of the caret, which a box that offers rows for what is typed there waits for.
      await each.press('End')
      await page.waitForTimeout(300)
    },

    /** Scrolls the list in the middle of the screen to its top or its end, as a few flicks do. */
    async scrollTo(end) {
      // A long list draws more as it is scrolled, so its end moves.
      for (let flick = 0; flick < 5; flick += 1) {
        await page.evaluate((where) => {
          for (const part of [0.5, 0.3, 0.7]) {
            let each = document.elementFromPoint(innerWidth / 2, innerHeight * part)
            while (each && !(each.scrollHeight > each.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(each).overflowY)))
              each = each.parentElement
            if (!each) continue
            // Not `scrollTo`, which on a list is the app's own, with its arguments the other way round.
            each.scrollTop = where === 'top' ? 0 : each.scrollHeight
            return
          }
        }, end)
        await page.waitForTimeout(250)
      }
    },

    /**
     * The same under a finger. A page's own scrolling is no drag to the app,
     * which tells the two apart, so the list is told of the finger as well.
     */
    async dragTo(end) {
      const finger = (event) =>
        page.evaluate((name) => {
          let each = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
          while (each && !(each.scrollHeight > each.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(each).overflowY)))
            each = each.parentElement
          let part = each && each[Object.keys(each).find((key) => key.startsWith('__reactFiber$'))]
          while (part && !part.memoizedProps?.[name]) part = part.return
          if (!part) throw new Error(`no list takes ${name}`)
          part.memoizedProps[name]({
            nativeEvent: {
              contentOffset: { x: 0, y: each.scrollTop },
              contentSize: { width: each.scrollWidth, height: each.scrollHeight },
              layoutMeasurement: { width: each.clientWidth, height: each.clientHeight },
            },
          })
        }, event)
      await finger('onScrollBeginDrag')
      await this.scrollTo(end)
      await finger('onScrollEndDrag')
      await page.waitForTimeout(300)
    },

    /**
     * Lets the page draw what it has. Its clock is stopped by now, and goes on a
     * second here; then only as far as a drawing that is still being made needs.
     */
    async settle() {
      await page.clock.runFor(1000)
      await page.waitForTimeout(250)
      const drawing = page.getByRole('progressbar').filter({ visible: true })
      for (let tries = 0; tries < 20 && (await drawing.count()); tries += 1) {
        await page.clock.runFor(10)
        await page.waitForTimeout(150)
      }
    },
  }
}
