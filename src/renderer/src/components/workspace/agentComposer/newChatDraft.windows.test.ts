// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'

test("another window's draft goes from this one's list when that window starts its chat", async () => {
  const drafts = await import('./newChatDraft')
  drafts.writeNewChatDraft('window-1', { prompt: 'mine' })
  drafts.writeNewChatDraft('window-2', { prompt: 'theirs' })
  drafts.flushNewChatDrafts()

  // This window is opened again: it reads what both windows wrote.
  vi.resetModules()
  const here = await import('./newChatDraft')
  expect(here.readNewChatDraft('window-1')?.prompt).toBe('mine')

  // The other window's chat started, so it wrote the list without its draft.
  const stored = JSON.parse(localStorage.getItem(here.NEW_CHAT_DRAFTS_STORAGE_KEY)!)
  stored.drafts = stored.drafts.filter((entry: { draft: { prompt: string } }) => entry.draft.prompt !== 'theirs')
  delete stored.current['window-2']
  localStorage.setItem(here.NEW_CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(stored))
  window.dispatchEvent(new StorageEvent('storage', { key: here.NEW_CHAT_DRAFTS_STORAGE_KEY }))
  expect(here.listNewChatDrafts().map((entry) => entry.draft.prompt)).toEqual(['mine'])

  // Typing here does not write it back.
  here.writeNewChatDraft('window-1', { prompt: 'mine, edited' })
  here.flushNewChatDrafts()
  expect(localStorage.getItem(here.NEW_CHAT_DRAFTS_STORAGE_KEY)).not.toContain('theirs')
})
