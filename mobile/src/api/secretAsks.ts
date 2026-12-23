import type { StudioClient } from "../../../packages/client-runtime/src/public";
import { StudioError } from "../../../packages/client-runtime/src/public";
import type { StudioSecretAsk } from "../../../packages/studio-protocol/src/public";
import { onDesktopWelcome, studioFailure, type DesktopTarget } from "./desktopStudio";

// The passwords, keys and other secrets that a chat's agent asks the person
// for (`secret.ask`), on the BuildDog that the chat lives on: the asks of one
// chat, followed with `agentSecrets.asks`, and the person's answer. A value
// goes up in `save` and nothing here keeps one or can read one back.

type ChatRef = { workspaceId: string; agentId: string };

/** Whether an answer was taken; when it was not, the sentence for the person. */
export type SecretAnswered = { ok: true } | { ok: false; message: string };

export type SecretAsksApi = {
  /**
   * Hear every ask of a chat, at once and on each change, until the returned
   * stop is called. The connection may close for good meanwhile, as when the
   * person leaves the app to copy a key: the asks are followed again once
   * there is a new one, and what was heard last stands until then.
   */
  follow(key: ChatRef, onAsks: (asks: readonly StudioSecretAsk[]) => void): () => void;
  save(key: ChatRef, name: string, values: Record<string, string>): Promise<SecretAnswered>;
  /** Decline an ask that waits, or forget what was saved for one. */
  dismiss(key: ChatRef, name: string): Promise<SecretAnswered>;
};

export function createSecretAsksApi(
  target: DesktopTarget,
  studio: () => Promise<StudioClient>,
  commandId: () => string,
): SecretAsksApi {
  const refOf = ({ workspaceId, agentId }: ChatRef) => ({ workspaceId, agentId });
  const answer = async (work: (client: StudioClient) => Promise<unknown>): Promise<SecretAnswered> => {
    try {
      await work(await studio());
      return { ok: true };
    } catch (error) {
      // A conflict is said in words for the person: answered already, or a value that cannot be used.
      return { ok: false, message: error instanceof StudioError && error.code === "conflict" ? error.message : studioFailure(error).message };
    }
  };
  return {
    follow(key, onAsks) {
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
            unsubscribe = client.subscribe(
              "agentSecrets.asks",
              { key: refOf(key) },
              {
                onPayload: ({ asks }) => {
                  if (!stopped && attached === client) onAsks(asks);
                },
              },
            );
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
    },
    save: (key, name, values) =>
      answer((client) => client.request("agentSecrets.save", { key: refOf(key), name, values, commandId: commandId() })),
    dismiss: (key, name) =>
      answer((client) => client.request("agentSecrets.dismiss", { key: refOf(key), name, commandId: commandId() })),
  };
}
