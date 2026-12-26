import { useCallback, useEffect, useRef, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { StudioCatalogueView } from '../../../../../packages/studio-protocol/src/public'
import { extensionCatalogueApi, type ExtensionCatalogueApi } from '../../studio/extensionCatalogue'
import { windowCatalogueLifecycle, type ModuleLifecycleClient } from '../../studio/moduleLifecycle'

// The catalogues Browse lists: their last copies at once, then read again from
// where they live. Adding and removing one is the owner's, from any window
// with a Studio (a browser tab too), and the page asks the person before it
// adds one. Given another machine, its catalogues, and its owner's lifecycle
// where this window's grant there holds it.

export function useExtensionCatalogues(
  far: { api: ExtensionCatalogueApi; lifecycle: ModuleLifecycleClient | null } | null = null,
) {
  const [catalogues, setCatalogues] = useState<StudioCatalogueView[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Reading again helps a read that failed, and does nothing for a refused removal.
  const [readFailed, setReadFailed] = useState(false)
  const [ownLifecycle] = useState(() => windowCatalogueLifecycle())
  const lifecycle = far ? far.lifecycle : ownLifecycle
  const api = far ? far.api : extensionCatalogueApi
  const fetchedFor = useRef<ExtensionCatalogueApi | null>(null)

  const load = useCallback(
    async (refresh: boolean) => {
      setLoading(true)
      try {
        const listed = await api.catalogues(refresh)
        // Another machine's answer, after the page moved on, is not this one's.
        if (fetchedFor.current !== api) return
        setCatalogues(listed)
        setError(null)
        setReadFailed(false)
      } catch (caught) {
        if (fetchedFor.current === api) {
          setError(errorMessage(caught))
          setReadFailed(true)
        }
      } finally {
        setLoading(false)
      }
    },
    [api],
  )

  useEffect(() => {
    if (fetchedFor.current === api) return
    fetchedFor.current = api
    setCatalogues([])
    void load(false).then(() => load(true))
  }, [api, load])

  const add = useCallback(
    async (url: string): Promise<{ ok: true; id: string } | { ok: false; message: string }> => {
      if (!lifecycle) return { ok: false, message: copy.settings.useExtensionCatalogues.onlyTheOwner }
      const answer = await lifecycle.addCatalogue(url)
      if (!answer.ok) return answer
      await load(false)
      return { ok: true, id: answer.catalogue.id }
    },
    [lifecycle, load],
  )

  const remove = useCallback(
    async (url: string) => {
      if (!lifecycle) return
      const answer = await lifecycle.removeCatalogue(url)
      // Refused, nothing changed, and reading the list again would clear why.
      if (!answer.ok) {
        setError(answer.message)
        setReadFailed(false)
      } else await load(false)
    },
    [lifecycle, load],
  )

  return {
    catalogues,
    loading,
    error,
    readFailed,
    refresh: () => void load(true),
    add: lifecycle ? add : null,
    remove: lifecycle ? remove : null,
    reload: () => load(false),
  }
}
