import { COMPUTER_INPUT_MAX_EVENTS, type ComputerInput } from "../../../../packages/studio-protocol/src/public";
import { queued } from "./touch";

/**
 * Sends what the person does to the page, in order and one call at a time.
 * What happens while a call is on its way waits and goes together in the next
 * one, so that a slow connection carries a few calls and not a backlog. After
 * a refusal what waits is dropped: it was meant for a page that the person no
 * longer has.
 */
export function createInputSender(
  send: (events: ComputerInput[]) => Promise<boolean>,
  onRefused: () => void,
): { push(events: readonly ComputerInput[]): void; drop(): void } {
  let waiting: ComputerInput[] = [];
  let sending = false;
  const pump = async () => {
    if (sending) return;
    sending = true;
    while (waiting.length > 0) {
      const now = waiting.slice(0, COMPUTER_INPUT_MAX_EVENTS);
      waiting = waiting.slice(COMPUTER_INPUT_MAX_EVENTS);
      if (await send(now)) continue;
      waiting = [];
      onRefused();
    }
    sending = false;
  };
  return {
    push: (events) => {
      if (events.length === 0) return;
      waiting = queued(waiting, events);
      void pump();
    },
    drop: () => {
      waiting = [];
    },
  };
}
