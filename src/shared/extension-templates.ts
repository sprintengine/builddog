// The SDK's templates that BuildDog does not offer yet: the New chat door's
// ideas and the extension.create tool leave them out, and the tests that hold
// both to the SDK's templates allow for them.
//
// `surface-panel` makes a panel that the worker serves, and Studio's own host
// cannot serve one until the wire between the worker and the window is built.
// The template stays in the SDK, with its tests, for that step to turn on.

export const HELD_BACK_EXTENSION_TEMPLATES: readonly string[] = ['surface-panel']
