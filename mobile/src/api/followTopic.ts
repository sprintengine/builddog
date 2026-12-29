import type { StudioClient } from "../../../packages/client-runtime/src/public";
import { onDesktopWelcome, type DesktopTarget } from "./desktopStudio";

/**
 * Follow one push topic of a chat's BuildDog until the returned stop is
 * called. The connection may close for good meanwhile, as when the person
 * leaves the app for a while: the topic is followed again once there is a new
 * one, and what was heard last stands until then.
 */
export function followTopic(
  target: DesktopTarget,
  studio: () => Promise<StudioClient>,
  /** Subscribes on a client. `current` says whether that client is still the one followed. */
  subscribe: (client: StudioClient, current: () => boolean) => () => void,
): () => void {
  let stopped = false;
  let attached: StudioClient | null = null;
  let unsubscribe: (() => void) | null = null;
  const attach = () =>
    void studio().then(
      (client) => {
        if (stopped || attached === client) return;
        attached = client;
        const forget = () => {
          if (attached === client) attached = null;
        };
        client.closed.then(forget, forget);
        unsubscribe = subscribe(client, () => !stopped && attached === client);
      },
      () => undefined,
    );
  attach();
  const stopWelcome = onDesktopWelcome(target, () => {
    if (!stopped) attach();
  });
  return () => {
    stopped = true;
    unsubscribe?.();
    stopWelcome();
  };
}
