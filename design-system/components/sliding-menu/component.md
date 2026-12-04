# Sliding menu

A menu with pages. A row whose choice leads to another choice slides the menu
to a page of its own; the back arrow at the top left of that page, and Escape,
slide it back. The menu takes the height of each page, and a final choice
applies and closes it, with no Save.

It is one component for every menu with choices (owner ruling 2026-12-03). The
composer's "+" menu is the first to stand on it; the knowledge base, a
schedule, a chat's fork and rewind, a new chat's project, machine and container, a chat's
Move to project and Snooze, and the account menu follow.

## When to use it

**The rule: a row slides when choosing it leads to another choice.** Rows that
do one thing straight away stay one click, on whatever page they are.

- Use it for a short chain of choices: a kind, then one of that kind.
- Use a [menu](../menu/component.md) when every row acts at once.
- Use a card (a [popover](../popover/component.md) with `role="dialog"`) for
  anything you browse or search through at length, such as the skills, plugins
  and MCP servers picker. **Never a sliding menu inside a card.**
- A page may hold a button only where it needs several values at once (a
  custom time, a new container). Everywhere else the row is the commit.

**Three levels at most:** the menu, a page, and a page from that page. A
choice deeper than that is a card. `SLIDING_MENU_MAX_DEPTH` refuses a fourth. A
row that would open a fourth level, or a page that is not there, is drawn
disabled without its ›, rather than promising a page that never opens.

### Why it slides rather than flies out

The kit's flyout ([menu](../menu/component.md) → Submenu) opens a second menu
beside the first. At phone width there is nowhere beside it to go, and two
menus side by side read as two menus. A sliding menu stays one surface the
width of its first page: the same on a desktop, in a narrow window and on the
phone.

## Anatomy

| Part            | Class                    | Notes                                                                                      |
| --------------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| Surface         | `.ds-popover`            | the shared shell, `role="menu"`, named by the host                                         |
| List            | `.ds-menu`               | vertical padding only, as for any menu                                                     |
| Viewport        | `.ds-sliding-menu`       | one page wide, clipped, the height of the page in view                                     |
| Track           | `.ds-sliding-menu-track` | the pages on the stack, side by side; slides by a page width                               |
| Page            | `.ds-sliding-menu-page`  | the first page is the menu's own rows; each later one is `role="group"` named by its title |
| Head            | `.ds-sliding-menu-head`  | pages after the first only: back arrow, glyph, title                                       |
| Back arrow      | `.ds-sliding-menu-back`  | a `menuitem` named "Back", first in the page's walk                                        |
| Row that slides | `.ds-menu-item`          | `aria-haspopup="menu"`, `aria-expanded`, the value in force in the hint slot, then a ›     |

Rows, separators and group labels are the [menu](../menu/component.md)'s, and a
row carrying a value is a [menu-option](../menu-option/component.md). A page
adds nothing to them.

## Behaviour

- **Sliding in.** Choosing a row with › (click, Enter, Space or ArrowRight)
  slides the track one page left and the viewport takes the new page's height.
  Focus moves to the new page: a field the page marks as where to start (a
  search), else the row carrying the value in force, else the first row after
  the back arrow.
- **Sliding back.** The back arrow, Escape or ArrowLeft slides one page right,
  and focus returns to the row that opened the page. ArrowLeft inside a text
  field moves the caret instead; Escape there still goes back.
- **Closing.** Escape on the first page closes the menu, as for any menu, and
  focus returns to the trigger. A final choice closes the whole menu from any
  page, and so does a press outside it.
- **Opening deeper.** A host may open the menu at a later page (a chip that
  opens the "+" menu at its knowledge base page). Its back arrow still leads to
  the pages above it.
- **Resizing.** The viewport follows the page in view while it is there, so a
  list that filters or a row that grows a line resizes the menu with it.

Motion is `motion.duration.deliberate` on `motion.ease.standard`, for the slide
and the height together, and none under reduced motion. The width never changes:
it is the host's, set once for the menu.

## Accessibility

- **Each page is announced by its title.** A page after the first is a
  `group` whose accessible name is its title, and focus moves into it as it
  slides in, so a screen reader says the page's name before its first row.
- **The pages not in view are inert.** They stay mounted so the way back is
  instant, but out of the tab order, the pointer and the accessibility tree.
  A page that slid out is removed once the slide is over.
- **The walk is the page in view.** ArrowUp and ArrowDown move through its
  rows, wrapping, the back arrow included; Home and End jump to its ends.
  Disabled rows are skipped.
- **A row that slides says so.** `aria-haspopup="menu"`, and `aria-expanded`
  is true while its page is on the stack.
- **A row that slides can be the value in force.** A machine whose page picks
  where on it is one of a set: `checked` makes the row a `menuitemradio`,
  and focus lands on it when the menu opens.
- **Escape never strands focus.** Going back puts focus on the row the page
  came from; closing puts it on the trigger.

## Shipped implementation

`src/renderer/src/components/ui/SlidingMenu.tsx`: `SlidingMenu` (the viewport,
the track and the pages, with the keyboard model), `SlidingMenuRow` (a menu item
with a ›), `useSlidingMenu` (for a page that goes back by itself) and
`focusSlidingMenu` (the host popover's `onOpenAutoFocus`). Pages are asked for
by id, so a page always draws from the host's current state.

Held by `ui/SlidingMenu.test.tsx` (paging, focus, Escape, the depth limit, the
inert pages), `agentComposer/ComposerPlusMenu.test.tsx` (the "+" menu on it),
and `agentComposer/ProjectSourceMenu.test.tsx` and `NewAgentPanel.test.tsx`
(New chat's project and machine chips), and `agentComposer/ContainerMenu.test.tsx` ("+" ▸ Container).
