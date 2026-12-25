/** An id for one command, so that a desktop carries it out once however often it is sent. `what` names it in the desktop's audit. */
export function commandIdFor(what: string): string {
  return `${what}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The same, for a command that needs no name of its own: a UUID where the engine makes them. */
export function newCommandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? commandIdFor("phone");
}
