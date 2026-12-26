// Which toast is on screen, and which wait behind it. A toast that offers
// something to press, such as Undo, keeps its place until it goes: a new one
// used to take it down at once, and its Undo with it. Everything else gives way
// to the newest, so what is on screen is never old news.

interface Queued {
  id: number;
  title: string;
  message?: string | undefined;
  action?: object | undefined;
}

/** How many wait behind an offer. More than this and the oldest of the plain ones goes unseen. */
export const TOASTS_WAITING = 3;

const same = (a: Queued, b: Queued) => a.title === b.title && a.message === b.message && !a.action && !b.action;

/** The toasts after `next` arrives; the first is the one on screen. */
export function toastArrives<T extends Queued>(toasts: readonly T[], next: T): T[] {
  const [shown, ...waiting] = toasts;
  if (!shown || (!shown.action && waiting.length === 0)) return [next];
  // The same words twice in a row are said once.
  if (toasts.some((toast) => same(toast, next))) return [...toasts];
  const queue = [...waiting, next];
  while (queue.length > TOASTS_WAITING) {
    const plain = queue.findIndex((toast) => !toast.action);
    queue.splice(plain === -1 ? 0 : plain, 1);
  }
  return [shown, ...queue];
}

/** The toasts after the one named goes. */
export const toastLeaves = <T extends Queued>(toasts: readonly T[], id: number): T[] =>
  toasts.filter((toast) => toast.id !== id);
