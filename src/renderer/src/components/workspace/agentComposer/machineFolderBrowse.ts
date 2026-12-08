import React from 'react'

// Walking another machine's folders from New chat's folder field. What is
// typed is read as the folder typed so far and the name being typed in it;
// the machine lists that folder's folders (`files.listFolders`), and the list
// under the field is those, narrowed by the name. Nothing here asks a machine
// that does not list folders: the field then takes a typed path as it did.

/** One folder inside the folder typed so far. */
export type BrowsedFolder = { name: string; repository: boolean }

/** A machine's answer for one folder: its full path there, and the folders in it. */
export type BrowsedFolders = { path: string; folders: BrowsedFolder[]; truncated: boolean }

/** How New chat walks a machine's folders; absent for a machine that does not list them. */
export type MachineFolderBrowse = {
  /** Whether the walk may start at the home folder: only a connection that names any folder there reads it. */
  fromHome: boolean
  /** The folders inside a folder there (`~` is its home folder), or null when it cannot be read. */
  list(path: string): Promise<BrowsedFolders | null>
}

/** What is typed, read as a path: the folder typed so far, and the unfinished name after it. */
export type TypedPath = {
  /** The text up to and including the last separator: `/home/dev/`, `~/`, `C:\`. A bare `~` is itself. */
  directory: string
  /** The text after the last separator: the name being typed, or empty. */
  segment: string
  /** The separator this path is written with, which a completed name is followed by. */
  separator: '/' | '\\'
  /** Whether the path starts at the home folder, so its full path is the machine's to say. */
  fromHome: boolean
}

/**
 * What is typed as a path, or null when it is not one: it starts with `/`,
 * with `~`, or with a Windows drive (`C:\`). A `/` path is split at `/` alone,
 * since a backslash is a letter of a name there; the other two are split at
 * either separator.
 */
export function parseTypedPath(text: string): TypedPath | null {
  const typed = text.trimStart()
  const fromHome = /^~(?:$|[\\/])/u.test(typed)
  const drive = /^[A-Za-z]:[\\/]/u.test(typed)
  if (!fromHome && !drive && !typed.startsWith('/')) return null
  if (typed === '~') return { directory: '~', segment: '', separator: '/', fromHome: true }
  const either = fromHome || drive
  const last = either ? Math.max(typed.lastIndexOf('/'), typed.lastIndexOf('\\')) : typed.lastIndexOf('/')
  // The separator written first is the one the path goes on in.
  const separator = either && /^[^\\/]*\\/u.test(typed) ? '\\' : '/'
  return { directory: typed.slice(0, last + 1), segment: typed.slice(last + 1), separator, fromHome }
}

/** The folder typed so far as the machine is asked for it: without its last separator, unless it is a root. */
export function directoryToList(typed: TypedPath): string {
  const directory = typed.directory
  if (directory === '~' || /^~[\\/]$/u.test(directory)) return '~'
  if (/^[\\/]+$/u.test(directory) || /^[A-Za-z]:[\\/]+$/u.test(directory)) return directory
  return directory.replace(/[\\/]+$/u, '')
}

/**
 * The folders to list for the name being typed, in name order: those whose
 * names start with it, or, when none does, those that contain it. A hidden
 * folder is listed only once the name starts with a dot.
 */
export function foldersMatching(folders: readonly BrowsedFolder[], segment: string): BrowsedFolder[] {
  const needle = segment.toLowerCase()
  const visible = folders.filter((folder) => needle.startsWith('.') || !folder.name.startsWith('.'))
  const starting = visible.filter((folder) => folder.name.toLowerCase().startsWith(needle))
  const matching =
    starting.length > 0 || needle === ''
      ? starting
      : visible.filter((folder) => folder.name.toLowerCase().includes(needle))
  return [...matching].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

/** The field's text once a listed folder is taken: the folder typed so far, the name, and a separator to go on from. */
export function completedPath(typed: TypedPath, name: string): string {
  const directory = typed.directory === '~' ? `~${typed.separator}` : typed.directory
  return `${directory}${name}${typed.separator}`
}

/**
 * The full path of what the field holds, as a chat is started in it. A path
 * from the home folder is full only once the machine has said where that is
 * (`listedPath`, the full path of the folder typed so far); null until then.
 */
export function typedFolderPath(typed: TypedPath, text: string, listedPath: string | null): string | null {
  if (!typed.fromHome) return text.trim().replace(/(.)[\\/]+$/u, '$1')
  if (listedPath === null) return null
  if (typed.segment === '') return listedPath
  const separator = listedPath.startsWith('/') ? '/' : '\\'
  return `${listedPath.replace(/[\\/]+$/u, '')}${separator}${typed.segment}`
}

/** What the machine has said of one folder: still asked, its folders, or that it cannot be read. */
export type FolderListing = { state: 'loading' } | { state: 'failed' } | ({ state: 'listed' } & BrowsedFolders)

const LOADING: FolderListing = { state: 'loading' }

/**
 * The machine's folders inside `directory`, asked once for each folder typed
 * while the menu is open. An answer is kept under the folder it was asked
 * for, so one that arrives after the text has moved on never replaces the
 * list for the text now in the field, and typing never waits for one. A
 * folder that could not be read is asked again the next time it is typed.
 */
export function useFolderListing(browse: MachineFolderBrowse | null, directory: string | null): FolderListing | null {
  const [answers, setAnswers] = React.useState<ReadonlyMap<string, FolderListing>>(() => new Map())
  const asked = React.useRef(new Set<string>())
  const browseRef = React.useRef(browse)
  browseRef.current = browse
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const browsing = browse !== null
  React.useEffect(() => {
    const list = browseRef.current?.list
    if (!browsing || !list || directory === null || asked.current.has(directory)) return
    asked.current.add(directory)
    // A folder that could not be read before is asked afresh, and shows as asked.
    setAnswers((current) => {
      if (!current.has(directory)) return current
      const next = new Map(current)
      next.delete(directory)
      return next
    })
    void list(directory)
      .catch(() => null)
      .then((answer) => {
        if (!mounted.current) return
        if (answer === null) asked.current.delete(directory)
        setAnswers((current) =>
          new Map(current).set(directory, answer === null ? { state: 'failed' } : { state: 'listed', ...answer }),
        )
      })
  }, [browsing, directory])
  if (!browsing || directory === null) return null
  return answers.get(directory) ?? LOADING
}
