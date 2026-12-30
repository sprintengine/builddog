import {
  STUDIO_FILE_SYSTEM_CAPABILITY,
  STUDIO_FILES_CAPABILITY,
} from '../../../../../packages/studio-protocol/src/public'
import { askEnvironment, withEnvironmentStudio, type EnvironmentTarget } from '../../studio/environmentStudio'
import { squarePicture } from './projectPicture'

// The pictures in a project's repositories, asked of the machine that they are
// on with the reads that the Files tab uses. A machine that does not let this
// window read its files offers none.

/** What the file search is asked for, one kind at a time. */
const KINDS = ['.png', '.svg', '.jpg', '.jpeg', '.webp', '.ico'] as const
const OF_EACH_KIND = 100
const SHOWN = 200
/** Names that an app's own mark usually has. */
const LIKELY = /^(?:app[-_]?icon|apple-touch-icon|favicon|icon|logo)/iu

const parts = (path: string): string[] => path.split(/[\\/]/u)

/** The likely ones first, then the ones nearest the top of a repository. */
function likelyFirst(a: string, b: string): number {
  const unlikely = (path: string): number => (LIKELY.test(parts(path).at(-1)!) ? 0 : 1)
  return unlikely(a) - unlikely(b) || parts(a).length - parts(b).length || a.localeCompare(b)
}

export async function repositoryPictures(target: EnvironmentTarget, folders: readonly string[]): Promise<string[]> {
  // A machine that can't be read offers nothing, and nobody is told these.
  const unserved = () => ({ code: 'outdated', message: '' })
  const logos = folders.map(async (folderPath) => {
    const answer = await askEnvironment(target, STUDIO_FILE_SYSTEM_CAPABILITY, unserved, (client) =>
      client.request('files.projectLogo', { folderPath }),
    )
    const path = answer.ok ? answer.value.logo?.path : undefined
    // A Mac app's icon file is one that no window draws.
    return path && !/\.icns$/iu.test(path) ? [path] : []
  })
  const found = folders.flatMap((rootPath, index) =>
    KINDS.map(async (kind) => {
      // Each search has a name of its own, since a new one ends the one before it by the same name.
      const channel = `project-pictures-${index}${kind}`
      const answer = await askEnvironment(target, STUDIO_FILES_CAPABILITY, unserved, (client) =>
        client.request('files.search', { rootPath, query: kind, limit: OF_EACH_KIND, channel }),
      )
      if (!answer.ok || !answer.value.ok) return []
      return answer.value.results.flatMap(({ path }) => (path.toLowerCase().endsWith(kind) ? path : []))
    }),
  )
  const [first, others] = await Promise.all([Promise.all(logos), Promise.all(found)])
  return [...new Set([...first.flat(), ...others.flat().sort(likelyFirst)])].slice(0, SHOWN)
}

/** One of them, made what a project keeps. Rejects for a file that holds no picture. */
export async function readRepositoryPicture(target: EnvironmentTarget, path: string): Promise<string> {
  const { dataUrl } = await withEnvironmentStudio(target, (client) => client.request('files.readImage', { path }))
  const [head = '', data = ''] = dataUrl.split(',')
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  return squarePicture(new Blob([bytes], { type: head.slice('data:'.length).split(';')[0] }))
}
