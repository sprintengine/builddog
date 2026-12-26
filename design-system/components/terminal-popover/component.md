# Terminal popover

A small, real terminal that floats just under the thing that opened it, for
one command that the person may need to answer: an install that asks for a
password, or a sign-in that waits for Enter before it opens the browser. The
tool card in a chat opens one for its Install and its Sign in. Extracted from
the source product's `TerminalPopover` primitive
(`src/renderer/src/components/ui/`).

Use a terminal tab when the person will keep working in the shell. Use this
when the shell exists for one command and should go away once it is done.

## Anatomy

| Part      | Class                         | Required                                                                                         |
| --------- | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Root      | `.ds-terminal-popover`        | yes. Fixed under its anchor, `z.popover`, `role="dialog"`, named by its close button's words     |
| Screen    | `.ds-terminal-popover-screen` | yes. The terminal itself, edge to edge, in the mono family                                       |
| Close     | `.ds-terminal-popover-close`  | yes. One icon button at the top right, the `CloseIconButton` of [button](../button/component.md) |
| Done line | `.ds-terminal-popover-done`   | only once the command ended well. One line over the terminal's foot, in `status.good`            |

The root wears the popover's chrome: a hairline of `border.default`,
`radius.overlay`, `bg.surface-raised` and `shadow.popover`. Its size is a
content measure, not a token: 380 by 150 pixels, about eight lines of the
terminal's small text. It sits a little in from its anchor's left edge and
just under it, and above it when there is no room below.

There is no title bar and no label. The terminal shows what runs, and the
close button is the only chrome.

## Variants

None in the product. The demo's `--inline` modifier draws it in the page flow
so that the catalogue can show it at rest.

**Rejected: a popover variant.** The popover closes on a click outside and on
Escape. A terminal takes every key, Escape included, and a stray click
elsewhere must not end an install. The two differ in the one behaviour that
defines a popover, so this is its own component.

## States

| State    | Treatment                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------ |
| Entering | A fade with a 4px rise from scale 0.97, over `motion.duration.normal` and `motion.ease.standard` |
| Running  | The terminal, live. The control that opened it says what runs ("Installing…") and is disabled    |
| Done     | The command exited with 0. The done line shows, and the popover closes itself a moment later     |
| Failed   | The command exited with anything else. The popover stays open, so that the person can read why   |

Under `prefers-reduced-motion: reduce` it appears without the entrance.

## Usage

**One command, then gone.** The owner types the command into a fresh shell
followed by the shell's own exit with the command's outcome, so that the
shell's exit code is the command's. It never reuses a shell that the person
works in.

**Closing ends the process.** The close button removes the popover and ends
the shell, whether or not the command finished. The owner then reads the
outcome again, as the tool card checks its tool again.

**It follows its anchor.** It is positioned in viewport coordinates from the
anchor's box, and placed again as the page scrolls or the window resizes.

## Accessibility

- `role="dialog"`, named by the close button's words ("Close the terminal").
- The terminal takes the keyboard while it is open. Keys and pastes stop at
  the popover's edge, so the page under it does not take them.
- The close button has an `aria-label` that names what it closes.
- The done line is `role="status"`, so a screen reader hears that it is done.
