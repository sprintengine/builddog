import { MACOS_NOTIFICATION_SETTINGS_URL, WINDOWS_NOTIFICATION_SETTINGS_URL } from '../../shared/agent-notifications'
import { MACOS_FILES_AND_FOLDERS_SETTINGS_URL } from '../../shared/conversation/macosPrivacyFolders'
import { copy } from '../../shared/copy'

export type SafeExternalUrl = { ok: true; url: string } | { ok: false; message: string }

// Terminal output is untrusted: only hand http/https to the OS so that schemes
// like file:, vscode:, or custom protocol handlers cannot be triggered by
// clicking text a process happened to print into the terminal.
export function safeExternalUrl(url: unknown): SafeExternalUrl {
  if (typeof url !== 'string' || url.trim() === '') {
    return { ok: false, message: copy.main.ipc.externalUrl.noLinkToOpen }
  }
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    return { ok: false, message: copy.main.ipc.externalUrl.notAValidLink(url) }
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, message: copy.main.ipc.externalUrl.cannotOpenLinksFromThe(protocol) }
  }
  return { ok: true, url }
}

/**
 * What a window may ask the OS to open: a web link, or one of the system
 * settings pages that the app sends a person to. Those are Files and Folders
 * on macOS, which a chat that macOS kept out of its folder offers to open, and
 * Notifications, for banners that the system holds back. Each is matched
 * whole, so no other settings page, and no other scheme, gets through.
 */
const SYSTEM_SETTINGS_PAGES: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [MACOS_FILES_AND_FOLDERS_SETTINGS_URL, MACOS_NOTIFICATION_SETTINGS_URL],
  win32: [WINDOWS_NOTIFICATION_SETTINGS_URL],
}

export function safeWindowExternalUrl(url: unknown, platform: NodeJS.Platform = process.platform): SafeExternalUrl {
  if (typeof url === 'string' && SYSTEM_SETTINGS_PAGES[platform]?.includes(url)) return { ok: true, url }
  return safeExternalUrl(url)
}
