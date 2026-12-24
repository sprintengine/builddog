import type { Resident, StudioSecretAsk } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// What the phone shows of what an agent asks the person for that its desktop
// holds: a key for a web API, and a yes to write to a chat with full access.

const words = copy.residents;

export type ResidentAsk = {
  kind: "key" | "chat";
  /** What the card of a secret draws. A yes has nothing to type. */
  ask: StudioSecretAsk;
  /** Under it, where what is given goes or how long it holds. */
  line: string;
};

/** The hosts that a key is sent to, as a person reads them. */
const hosts = (sites: readonly string[]): string[] => sites.map((site) => site.replace(/^https:\/\//u, ""));

export function waitingAsks({ name, keys = [], chats = [] }: Resident): ResidentAsk[] {
  return [
    ...keys.flatMap(({ state, sites, ...key }): ResidentAsk[] =>
      state === "waiting"
        ? [
            {
              kind: "key",
              ask: {
                ...key,
                state,
                use: { kind: "site", sites },
                fields: [{ name: "value", label: key.title, hidden: true, optional: false }],
              },
              line: words.keyKept(name, hosts(sites)),
            },
          ]
        : [],
    ),
    ...chats.flatMap(({ state, chat, title, machine, ownSettings }): ResidentAsk[] =>
      state === "waiting"
        ? [
            {
              kind: "chat",
              ask: {
                name: chat,
                title: words.mayWrite(name, title, machine),
                reason: words.mayWriteWhat(name, ownSettings === true),
                state,
                use: { kind: "site", sites: [] },
                fields: [],
              },
              line: words.mayWriteUntil(name),
            },
          ]
        : [],
    ),
  ];
}

export type ResidentHolding = { kind: "key" | "chat"; id: string; title: string; about: string };

/** What the agent was given and still has. */
export function holdings({ keys = [], chats = [] }: Resident): ResidentHolding[] {
  return [
    ...keys.flatMap((key): ResidentHolding[] =>
      key.state === "saved" ? [{ kind: "key", id: key.name, title: key.title, about: hosts(key.sites).join(", ") }] : [],
    ),
    ...chats.flatMap(({ state, chat, title, machine, ownSettings }): ResidentHolding[] =>
      state === "allowed"
        ? [
            {
              kind: "chat",
              id: chat,
              title: title ?? words.aChat,
              about: words.mayBeWrittenTo(machine, ownSettings === true),
            },
          ]
        : [],
    ),
  ];
}
