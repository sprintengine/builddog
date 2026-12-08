// The names an extension imports this SDK by. Before BuildDog the SDK was
// published as @sprintengine/extension-sdk, and extensions and projects that
// were written then still import that name. Everything that resolves the SDK
// by name accepts both names: a worker's import of the copy the app lends it,
// and the CLI's test runner. The worker entry
// cannot import this file, because it bundles nothing but Node's own modules,
// so it names the same two packages itself (worker-entry.ts).
//
// Imports nothing, so any part of the SDK may import it.

/** The SDK's package name. */
export const EXTENSION_SDK_PACKAGE = '@builddog/extension-sdk'

/** Every name an extension may import the SDK by, the package's own name first. */
export const EXTENSION_SDK_PACKAGES: readonly string[] = [EXTENSION_SDK_PACKAGE, '@sprintengine/extension-sdk']

/** A pattern that matches a static import of the surfaces module under any of the SDK's names. */
export const IMPORTS_SURFACES_PATTERN = String.raw`\bfrom\s*['"](?:${EXTENSION_SDK_PACKAGES.map((name) => name.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')).join('|')})\/surfaces(?:\/[\w-]+)?['"]`
