/**
 * The Import from Git page's list of the person's GitHub repositories, as the
 * machine that clones them sees them: its own `gh` sign-in lists them, a
 * machine signed out offers its sign-in, and a machine without `gh` lists
 * nothing and says nothing. Typing in the field narrows the list; picking a
 * row fills the field with its clone URL. Owner ruling 2026-12-20, which
 * brings back the list that was taken out on 2026-11-15: the list now stands
 * in for examples of what the field takes.
 */
import React from 'react'

import type { VersionControlRepository } from '../../../../../../packages/studio-protocol/src/public'
import type { GitHubAccount, ProjectSources } from '../../../studio/projectSources'
import { validateCloneUrl } from '../../../../../shared/git-clone-url'

/** How many pages of 100 are read, at most, while a search finds nothing in the ones read so far. */
const MAX_PAGES = 10

/** The repositories whose `owner/name` holds what is typed, in the order the machine listed them. */
export function repositoriesMatching(
  repositories: readonly VersionControlRepository[],
  typed: string,
): VersionControlRepository[] {
  const needle = typed.trim().toLowerCase()
  if (!needle) return [...repositories]
  return repositories.filter((repository) => repository.fullName.toLowerCase().includes(needle))
}

/** A bare `owner/name`, which is a search until no repository of the person's matches it. */
const BARE_NAME = /^[\w.-]+\/[\w.-]+$/u

/**
 * Whether the list makes way for the rest of the form. It does for a row
 * picked, which fills the field with that repository's clone URL, and for any
 * repository the field takes that is plainly not a search: a URL with or
 * without its scheme, or a pasted `git clone` command. A bare `owner/name`
 * is a search while any of the person's repositories may still match it,
 * and once none can (`exhausted`: every page that will be read is in), it is
 * someone else's repository to clone.
 */
export function listMakesWay(
  typed: string,
  repositories: readonly VersionControlRepository[],
  exhausted: boolean,
): boolean {
  const text = typed.trim()
  if (!text) return false
  if (repositories.some((repository) => repository.cloneUrl === text || repository.fullName === text)) return true
  if (!validateCloneUrl(text).ok) return false
  if (!BARE_NAME.test(text)) return true
  return exhausted && repositoriesMatching(repositories, text).length === 0
}

export type GitHubSignIn =
  { state: 'starting' } | { state: 'waiting'; code: string | null } | { state: 'failed'; message: string }

export type GitHubRepositories = {
  /** Null while the machine is asked. */
  account: GitHubAccount | null
  repositories: VersionControlRepository[]
  /** A page is being read. */
  loading: boolean
  /** No more pages will be read for what is typed: every one there is, or as many as are read. */
  exhausted: boolean
  signIn: GitHubSignIn | null
  startSignIn(): void
}

/**
 * Reads the machine's account and its repositories while the page is open,
 * and reads further pages while what is typed finds nothing in those read so
 * far. A sign-in still waiting when the page closes is cancelled.
 */
export function useGitHubRepositories(
  sources: ProjectSources,
  typed: string,
  openLink: (url: string) => void,
): GitHubRepositories {
  const [account, setAccount] = React.useState<GitHubAccount | null>(null)
  const [repositories, setRepositories] = React.useState<VersionControlRepository[]>([])
  const [pages, setPages] = React.useState<{ read: number; more: boolean }>({ read: 0, more: false })
  const [loading, setLoading] = React.useState(false)
  const [signIn, setSignIn] = React.useState<GitHubSignIn | null>(null)
  const active = React.useRef(true)
  const signInId = React.useRef<string | null>(null)

  const readPage = React.useCallback(
    async (page: number) => {
      setLoading(true)
      const listed = await sources.listRepositories(page).catch(() => null)
      if (!active.current) return
      setLoading(false)
      // A list that could not be read is said as nothing, as on a machine
      // without `gh`: a pasted URL still clones.
      if (!listed?.ok) {
        if (page === 1) setAccount('absent')
        // A later page refused (GitHub's rate limit, say) ends the reading:
        // what was read stays, and it is not asked for again.
        else setPages((current) => ({ ...current, more: false }))
        return
      }
      setRepositories((current) => (page === 1 ? listed.repositories : [...current, ...listed.repositories]))
      setPages({ read: page, more: listed.more })
    },
    [sources],
  )

  const readAccount = React.useCallback(async () => {
    const standing = await sources.githubAccount().catch((): GitHubAccount => 'absent')
    if (!active.current) return
    setAccount(standing)
    if (standing === 'signed-in') await readPage(1)
  }, [sources, readPage])

  React.useEffect(() => {
    active.current = true
    void readAccount()
    return () => {
      active.current = false
      if (signInId.current) void sources.cancelSignIn(signInId.current)
    }
  }, [readAccount, sources])

  // A search that finds nothing in the pages read so far reads the next one.
  // A URL is no search, so it reads none.
  const text = typed.trim()
  const searching = Boolean(text) && !(validateCloneUrl(text).ok && !BARE_NAME.test(text))
  const found = repositoriesMatching(repositories, typed).length
  const exhausted = !loading && (!pages.more || pages.read >= MAX_PAGES)
  React.useEffect(() => {
    if (!searching || found > 0 || exhausted || loading) return
    void readPage(pages.read + 1)
  }, [searching, found, exhausted, loading, pages, readPage])

  const startSignIn = React.useCallback(() => {
    if (signIn && signIn.state !== 'failed') return
    setSignIn({ state: 'starting' })
    void (async () => {
      const started = await sources.signInToGitHub()
      if (!active.current) return
      if (!started.ok) {
        setSignIn({ state: 'failed', message: started.message })
        return
      }
      signInId.current = started.id
      setSignIn({ state: 'waiting', code: started.code })
      openLink(started.url)
      const done = await sources.waitForSignIn(started.id)
      signInId.current = null
      if (!active.current) return
      if (!done.ok) {
        setSignIn({ state: 'failed', message: done.message })
        return
      }
      setSignIn(null)
      await readAccount()
    })()
  }, [signIn, sources, openLink, readAccount])

  return { account, repositories, loading, exhausted, signIn, startSignIn }
}
