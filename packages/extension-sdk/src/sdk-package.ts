// The name an extension imports this SDK by. Everything that resolves the SDK
// by name uses it: a worker's import of the copy the app lends it, and the
// CLI's test runner. The worker entry cannot import this file, because it
// bundles nothing but Node's own modules, so it names the package itself
// (worker-entry.ts).
//
// Imports nothing, so any part of the SDK may import it.

/** The SDK's package name. */
export const EXTENSION_SDK_PACKAGE = '@builddog/extension-sdk'

/** A pattern that matches a static import of the surfaces module from the SDK. */
export const IMPORTS_SURFACES_PATTERN = String.raw`\bfrom\s*['"]${EXTENSION_SDK_PACKAGE.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')}\/surfaces(?:\/[\w-]+)?['"]`
