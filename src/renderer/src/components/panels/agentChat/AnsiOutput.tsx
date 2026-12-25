import { useSyncExternalStore, type CSSProperties } from 'react'
import type { AnsiColor, AnsiLine, AnsiSpan } from '../../../../../shared/conversation/ansi'
import { getTerminalAnsiPalette, getTerminalThemeEpoch, subscribeTerminalTheme } from '../../../utils/terminalTheme'

function colorValue(color: AnsiColor | undefined, palette: string[]): string | undefined {
  if (!color) return undefined
  if (color.kind === 'rgb') return `rgb(${color.r} ${color.g} ${color.b})`
  if (color.index < 16) return palette[color.index]
  if (color.index < 232) {
    const value = color.index - 16
    const steps = [0, 95, 135, 175, 215, 255]
    return `rgb(${steps[Math.floor(value / 36)]} ${steps[Math.floor(value / 6) % 6]} ${steps[value % 6]})`
  }
  const gray = 8 + (color.index - 232) * 10
  return `rgb(${gray} ${gray} ${gray})`
}

/** Text in the terminal's own colours needs no element of its own. */
function isPlain({ text: _, ...style }: AnsiSpan): boolean {
  return Object.values(style).every((value) => !value)
}

function spanStyle(span: AnsiSpan, palette: string[]): CSSProperties {
  const foreground = colorValue(span.fg, palette) ?? 'var(--terminal-fg)'
  const background = colorValue(span.bg, palette) ?? 'var(--terminal-bg)'
  return {
    color: span.inverse ? background : foreground,
    backgroundColor: span.inverse ? foreground : span.bg ? background : undefined,
    fontWeight: span.bold ? 'var(--sem-font-weight-emphasis)' : undefined,
    fontStyle: span.italic ? 'italic' : undefined,
    textDecoration:
      [span.underline ? 'underline' : '', span.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    opacity: span.dim ? 'var(--sem-opacity-dimmed)' : undefined,
  }
}

// Lines drawn together in a long log. The browser lays a group out once it
// comes near the window, and until then takes each of its lines for one row
// high: "Show full output" on a few megabytes is tens of thousands of lines, of
// which a step shows a dozen. They are all in the page, so a selection and the
// browser's own find still reach them.
const GROUP_LINES = 200

function OutputLine({ line, palette }: { line: AnsiLine; palette: string[] }) {
  return (
    <div>
      {line.length
        ? line.map((span, index) =>
            isPlain(span) ? (
              span.text
            ) : (
              <span key={index} style={spanStyle(span, palette)}>
                {span.text}
              </span>
            ),
          )
        : '\u00a0'}
    </div>
  )
}

export function AnsiOutput({ lines }: { lines: AnsiLine[] }) {
  useSyncExternalStore(subscribeTerminalTheme, getTerminalThemeEpoch, getTerminalThemeEpoch)
  const palette = getTerminalAnsiPalette()
  const draw = (part: AnsiLine[]) => part.map((line, index) => <OutputLine key={index} line={line} palette={palette} />)
  const groups =
    lines.length > GROUP_LINES * 2
      ? Array.from({ length: Math.ceil(lines.length / GROUP_LINES) }, (_, group) =>
          lines.slice(group * GROUP_LINES, (group + 1) * GROUP_LINES),
        )
      : null
  return (
    <div className="overflow-x-auto whitespace-pre-wrap font-mono text-[color:var(--terminal-fg)]">
      {groups
        ? groups.map((group, index) => (
            <div
              key={index}
              data-output-group=""
              style={{ contentVisibility: 'auto', containIntrinsicBlockSize: `auto ${group.length}lh` }}
            >
              {draw(group)}
            </div>
          ))
        : draw(lines)}
    </div>
  )
}
