// The phone app's screens, read from the routes that its navigators declare, so
// that one that is added without a picture is named (`npm run lint` at the root).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function routes(root) {
  const source = readFileSync(join(root, 'mobile/src/navigation/types.ts'), 'utf8')
  const lists = [...source.matchAll(/export type (?:Gate|Home)StackParamList = \{\n([\s\S]*?)\n\};/g)]
  return [...new Set(lists.flatMap(([, list]) => [...list.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1])))]
}
