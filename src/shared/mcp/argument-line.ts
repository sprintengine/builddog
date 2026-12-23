// A command's arguments as a person types them on one line, and back.
//
// Quotes keep spaces together, as in a shell. Inside single quotes everything
// is literal. A backslash keeps the quote or the space after it, except in a
// Windows path, where it is always itself. Nothing is expanded: no variables,
// no `~`.

/** The arguments of a line, or null when a quote in it is never closed. */
export function argumentsOfLine(line: string): string[] | null {
  const args: string[] = []
  let current: string | null = null
  let quote: '"' | "'" | null = null
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!
    const next = line[index + 1]
    if (quote) {
      if (char === quote) quote = null
      else if (quote === '"' && char === '\\' && next === '"' && !isWindowsPath(current)) {
        current += '"'
        index += 1
      } else current += char
    } else if (char === '"' || char === "'") {
      quote = char
      current ??= ''
    } else if (/\s/u.test(char)) {
      if (current !== null) args.push(current)
      current = null
    } else if (char === '\\' && next !== undefined && /["'\s]/u.test(next) && !isWindowsPath(current)) {
      current = `${current ?? ''}${next}`
      index += 1
    } else current = `${current ?? ''}${char}`
  }
  if (quote) return null
  if (current !== null) args.push(current)
  return args
}

const isWindowsPath = (text: string | null): boolean => /^(?:[A-Za-z]:|\\)/u.test(text ?? '')

/** Arguments as a line that reads back as the same arguments. */
export function lineOfArguments(args: readonly string[]): string {
  return args
    .map((arg) => {
      if (arg !== '' && !/[\s"'\\]/u.test(arg)) return arg
      const quoted = [`"${arg}"`, arg, `'${arg}'`].find((text) => {
        // With another after it, since a backslash at the end could take the space between them.
        const read = argumentsOfLine(`${text} next`)
        return read?.length === 2 && read[0] === arg
      })
      return quoted ?? `'${arg.replaceAll("'", `'"'"'`)}'`
    })
    .join(' ')
}

/** The line to show for a server: the one that was typed, while it still says the same arguments. */
export function shownArgumentLine(server: { args?: readonly string[]; argsLine?: string }): string {
  const args = server.args ?? []
  const typed = server.argsLine === undefined ? null : argumentsOfLine(server.argsLine)
  const same = typed?.length === args.length && typed.every((arg, index) => arg === args[index])
  return same ? server.argsLine! : lineOfArguments(args)
}
