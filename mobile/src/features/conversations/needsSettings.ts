/**
 * The phone was told not to let the app use something (the camera, the
 * photos), and will not ask again: only its own Settings can change that, so
 * whoever shows this error offers the way there.
 */
export class NeedsSettings extends Error {}
