import { copy } from '../../../../shared/copy'
import { onExtensionRetired } from '../../modules/extension-surfaces'
import type { RendererHost } from '../../modules/renderer-host'
import type { ChoiceDialogOptions, DialogChoice } from '../ui/ConfirmDialog'

// How a surface panel opens a web address in the system browser: a Link that
// the window drew, or an `openUrl` that the panel's worker sent. The person is
// asked first, and "Always allow" keeps the answer for that extension and that
// host. A mail address opens in the mail app without a question.
//
// The answer is kept in the memory of the window that asked, for its session.
// A desktop window, a paired window and a browser tab each keep their own, so
// each asks once. It is forgotten when the extension is taken out of the
// window (uninstalled, switched off, no longer approved), and asked again.

const allowedHosts = new Map<string, Set<string>>()

export function forgetAllowedHosts(extensionKey: string): void {
  allowedHosts.delete(extensionKey)
}

onExtensionRetired(forgetAllowedHosts)

export type ExtensionOpenerOptions = {
  extensionKey: string
  /** The name that the question gives the extension. */
  extensionName: string
  /** The window's dialogs; null where there are none, and then nothing opens. */
  dialog: () => { choose(options: ChoiceDialogOptions): Promise<DialogChoice> } | null
  /** The system browser, once the person agreed. */
  openWeb: (url: string) => Promise<boolean>
  /** A mail address; absent, the window opens it. */
  openMail?: (url: string) => void
  /** Aborted when the panel closes: a question that is still open is withdrawn. */
  signal: AbortSignal
}

/**
 * The system browser, through the extension's host in this window. An
 * extension that another machine runs has none here, and the window's own link
 * path opens the address.
 */
export function openWebThrough(host: Pick<RendererHost, 'openExternal'> | null | undefined) {
  return async (url: string): Promise<boolean> =>
    host ? (await host.openExternal(url)).ok : ((await window.api?.openExternal?.(url))?.ok ?? false)
}

/** Open `url`, after asking the person when it is a web address. Answers whether it opened. */
export type ExtensionOpener = (url: string) => Promise<boolean>

export function createExtensionOpener(options: ExtensionOpenerOptions): ExtensionOpener {
  const { extensionKey, signal } = options
  return async (url) => {
    if (signal.aborted) return false
    if (/^mailto:/iu.test(url)) {
      if (options.openMail) options.openMail(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
      return true
    }
    let target: URL
    try {
      target = new URL(url)
    } catch {
      return false
    }
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false
    // The address as this parser read it is what is shown and opened, so the
    // system's own parser cannot find another host in the given text.
    url = target.href
    if (!allowedHosts.get(extensionKey)?.has(target.host)) {
      const dialog = options.dialog()
      if (!dialog) return false
      const choice = await dialog.choose({
        title: copy.extensions.extensionOpener.wantsToOpen(options.extensionName, target.host),
        body: url.length > 300 ? `${url.slice(0, 300)}…` : url,
        confirmLabel: copy.extensions.extensionOpener.open,
        alternateLabel: copy.extensions.extensionOpener.alwaysAllow(target.host),
        cancelLabel: copy.extensions.extensionOpener.cancel,
        signal,
      })
      if (choice === 'cancel' || signal.aborted) return false
      if (choice === 'alternate') {
        let hosts = allowedHosts.get(extensionKey)
        if (!hosts) allowedHosts.set(extensionKey, (hosts = new Set()))
        hosts.add(target.host)
      }
    }
    return options.openWeb(url)
  }
}
