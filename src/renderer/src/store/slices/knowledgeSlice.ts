import { launchSettingsClient } from '../launchSettingsClient'
import type { AppSettings } from '../../../../shared/workspace'
import {
  normalizeProjectKnowledgeRoots as normalizeRoots,
  normalizeProjectKnowledgeValue,
  normalizeProjectRootKey,
  type ProjectKnowledgeValue,
} from '../../../../shared/knowledge-base'

// Each project's knowledge base (Settings ▸ Knowledge): what a chat or an
// agent launched in the project is told about. This window's copy of this
// machine's setting; the "+" menu and Settings set it through the Studio's
// `knowledgeBase.set`, which fills in what a kind needs (a repository's local
// copy, a server's name). This setter remains for a value already whole.

export function normalizeProjectKnowledgeRoots(roots: unknown): Record<string, ProjectKnowledgeValue | null> {
  return normalizeRoots(roots)
}

export type KnowledgeSlice = {
  setProjectKnowledgeRoot: (projectRoot: string, knowledge: ProjectKnowledgeValue | null) => void
}

type KnowledgeSliceCarrier = { appSettings: AppSettings }
type KnowledgeSliceSet = (mutator: (state: KnowledgeSliceCarrier) => void) => void

export function createKnowledgeSlice(set: KnowledgeSliceSet): KnowledgeSlice {
  return {
    // Knowledge roots are one of main's launch settings: the change applies
    // here at once and goes to main as a one-key patch (null removes it);
    // main's answer replaces this window's copy (launchSettingsClient).
    setProjectKnowledgeRoot: (projectRoot, knowledge) => {
      const key = normalizeProjectRootKey(projectRoot)
      if (!key) return
      const normalized = normalizeProjectKnowledgeValue(knowledge)
      set((state) => {
        state.appSettings.projectKnowledgeRoots = normalizeRoots(state.appSettings.projectKnowledgeRoots)
        if (normalized) {
          state.appSettings.projectKnowledgeRoots[key] = normalized
        } else {
          delete state.appSettings.projectKnowledgeRoots[key]
        }
      })
      launchSettingsClient.update({ projectKnowledgeRoots: { [key]: normalized } })
    },
  }
}
