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

/**
 * Whether the list makes way for the rest of the form: the field holds a URL
 * (it was pasted, not searched for), or a row was picked, which fills it with
 * that repository's clone URL.
 */
export function listMakesWay(typed: string, repositories: readonly VersionControlRepository[]): boolean {
  const text = typed.trim()
  if (/^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/iu.test(text)) return true
  return repositories.some((repository) => repository.cloneUrl === text || repository.fullName === text)
}

export type GitHubSignIn =
  { state: 'starting' } | { state: 'waiting'; code: string | null } | { state: 'failed'; message: string }

export type GitHubRepositories = {
  /** Null while the machine is asked. */
  account: GitHubAccount | null
  repositories: VersionControlRepository[]
  /** A page is being read. */
  loading: boolean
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
      // A list that could not be read is said as nothing: a pasted URL still clones.
      if (!listed?.ok) return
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
  const found = repositoriesMatching(repositories, typed).length
  React.useEffect(() => {
    if (!typed.trim() || found > 0 || loading || !pages.more || pages.read >= MAX_PAGES) return
    void readPage(pages.read + 1)
  }, [typed, found, loading, pages, readPage])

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

  return { account, repositories, loading, signIn, startSignIn }
}
