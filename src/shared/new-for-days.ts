// How long "New" lasts, in days, everywhere the app says it.
//
// The model picker's chip wears the word on a model a probe on this machine
// first listed recently (mergeCliModelCatalog in src/shared/cli-model-catalog.ts).
// The built-in Design door wore it too, until Design became an extension. A
// person reads one word, so every place that says it must agree about how long
// it lasts, and a second number typed out somewhere else is exactly how they
// would disagree. Import this constant; do not restate it. A week, the same as
// a release date gives (below), so that the two ways of being new last as
// long as each other.
export const NEW_FOR_DAYS = 7

export const NEW_FOR_MS = NEW_FOR_DAYS * 24 * 60 * 60 * 1000

// A model the manifest says came out recently is New for a week from its
// release (src/shared/cli-model-manifest.ts), counted from the release rather
// than from when this machine first saw it: a model a week past its release is
// no longer news to anyone, however recently this machine's CLI started
// listing it. For a model the manifest knows, its word decides and the date
// that this machine first listed it is not read.
export const MODEL_RELEASE_NEW_FOR_DAYS = 7

export const MODEL_RELEASE_NEW_FOR_MS = MODEL_RELEASE_NEW_FOR_DAYS * 24 * 60 * 60 * 1000
