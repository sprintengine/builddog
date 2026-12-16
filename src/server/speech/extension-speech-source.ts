import type { LoadMainModulesResult } from '../../main/module-host/load-modules'
import { copy } from '../../shared/copy'
import type { InstalledExtensionsPlan } from '../extensions/extension-plan'
import type { SpeechProviderEntry, SpeechProviderSource } from './speech-service'

// Dictation's speech providers, as the installed extensions contribute them:
// the providers of the extensions that may run here now, and calls to their
// workers' methods through the module kernel, as the client that dictated.

export type ExtensionSpeechSourceOptions = {
  /** What the kernel loaded the installed extensions as, or null before the first load. */
  plan(): InstalledExtensionsPlan | null
  /** The module kernel, or null before the first load. */
  kernel(): LoadMainModulesResult['kernel'] | null
  /** Whether the extension is switched on here and its worker has not been stopped for good. */
  running(extensionId: string): boolean
}

export function createExtensionSpeechSource(options: ExtensionSpeechSourceOptions): SpeechProviderSource {
  return {
    list() {
      const plan = options.plan()
      const kernel = options.kernel()
      if (!plan || !kernel) return []
      const listed: SpeechProviderEntry[] = []
      for (const [extensionId, contributed] of Object.entries(plan.speechProviders)) {
        if (!options.running(extensionId)) continue
        // The approval as it stands now: a provider whose permission was taken away is not offered.
        if (!kernel.extensionGrant(extensionId)?.includes('speech:provide')) continue
        for (const provider of contributed.providers)
          listed.push({
            key: `${extensionId}/${provider.id}`,
            name: provider.name,
            extensionId,
            extensionName: contributed.name,
            polish: provider.polish !== undefined,
            ...(provider.languages ? { languages: [...provider.languages] } : {}),
            transcribeMethod: provider.transcribe,
            ...(provider.polish === undefined ? {} : { polishMethod: provider.polish }),
          })
      }
      return listed
    },
    async call({ extensionId, method, params, timeoutMs, invoker, clientId }) {
      const kernel = options.kernel()
      if (!kernel) return { ok: false, message: copy.server.desktop.serverModules.extensionIsNotRunningOn(extensionId) }
      // The guide asks for `read`. A worker that registered the method as
      // `operate` is called that way once its declaration is known.
      const declared = () => kernel.declaredMethods(extensionId).find((entry) => entry.name === method)?.access
      const call = (access: 'read' | 'operate') =>
        kernel.callModuleMethod({ moduleId: extensionId, method, access, params, clientId, invoker, timeoutMs })
      const first = declared() ?? 'read'
      let outcome = await call(first)
      const now = declared()
      if (!outcome.ok && outcome.code === 'extension_method_unknown' && now !== undefined && now !== first)
        outcome = await call(now)
      if (!outcome.ok) return { ok: false, message: outcome.message }
      return outcome.answer.ok
        ? { ok: true, result: outcome.answer.result }
        : { ok: false, message: outcome.answer.message }
    },
  }
}

/**
 * The name of the extension whose speech provider `method` is, when it is
 * one; null otherwise. A speech provider's methods are BuildDog's own to call:
 * a client that could call one would hand the worker a path of its choosing
 * to read, so `extension.read` and `extension.operate` refuse them.
 */
export function speechMethodOwner(
  plan: InstalledExtensionsPlan | null,
  extensionId: string,
  method: string,
): string | null {
  const contributed = plan?.speechProviders[extensionId]
  if (!contributed) return null
  return contributed.providers.some((provider) => provider.transcribe === method || provider.polish === method)
    ? contributed.name
    : null
}
