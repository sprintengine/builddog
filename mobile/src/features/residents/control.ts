import type { ComputerView } from "../../../../packages/studio-protocol/src/public";
import type { ComputerApi } from "../../api/residents";

/**
 * Asks for control of an agent's page, and gives it back when the person
 * leaves. An ask that is still on its way counts as control, since the server
 * grants it after the person has gone, and the agent would then wait for
 * nobody. A person who only watched gives nothing back: that would also end
 * the agent's request for help.
 */
export function createControlKeeper(api: Pick<ComputerApi, "take" | "handBack">): {
  take: ComputerApi["take"];
  /** The person left the page, which stood under `control` when it was last heard of. */
  leave(control: ComputerView["control"]): void;
} {
  let taking = 0;
  return {
    take: async () => {
      taking += 1;
      try {
        return await api.take();
      } finally {
        taking -= 1;
      }
    },
    leave: (control) => {
      // The server answers one connection in order, so this comes after an ask that was sent before it.
      if (taking > 0 || control === "you") void api.handBack();
    },
  };
}
