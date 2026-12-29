import type { ArtifactsApi } from "../api/artifacts";
import type { StudioArtifact } from "../../../packages/studio-protocol/src/public";

// What the harness's fake desktop keeps of what a chat's agent made and named
// (`artifact.save`): a page worked on three times, a document, a diagram and
// a picture, one of each kind that the phone draws. They belong to
// `ws-artifacts`; the chat `ws-artifact-link` only links to one of them.

export const ARTIFACTS_CHAT = { workspaceId: "ws-artifacts", agentId: "agent-artifacts" };
/** The fixture desktop's environment id, which a link to one of its artifacts names. */
export const VERIFY_ENVIRONMENT = "env-dev-macbook-air";

/** A sub-agent of that chat, which only a link leads to here. */
export const ARTIFACTS_SUBAGENT = { agentId: "agent-tax", title: "Check the tax" };

const at = (minutesAgo: number) => Date.now() - minutesAgo * 60_000;

export const FAKE_ARTIFACTS: StudioArtifact[] = [
  {
    id: "checkout",
    title: "Checkout",
    format: "page",
    versions: [
      { version: 3, at: at(90), note: "One column, and the total by the button" },
      { version: 2, at: at(110), note: "Delivery before payment" },
      { version: 1, at: at(130) },
    ],
  },
  { id: "launch-plan", title: "Launch plan", format: "document", versions: [{ version: 1, at: at(80) }] },
  { id: "order-flow", title: "How an order is placed", format: "diagram", versions: [{ version: 1, at: at(70) }] },
  { id: "basket", title: "The basket, as it is today", format: "picture", versions: [{ version: 1, at: at(60) }] },
];

// design-tokens-allow: a page an agent drew, which carries its own colours.
const field = (label: string) =>
  `<label style="display:block;margin:0 0 8px"><input placeholder="${label}" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #cbd0dc;border-radius:8px;font:inherit;background:#fff;color:#1b2036"></label>`;
// design-tokens-allow: a page an agent drew, which carries its own colours.
const page = (body: string) =>
  `<style>h1,h3{color:#1b2036}</style><div style="background:#fff;color:#1b2036;border-radius:12px;padding:20px"><h1 style="margin:0 0 16px;font-size:24px">Checkout</h1>${body}</div>`;

const DOCUMENT = `# Launch plan

We open the new checkout to a few people first, and to everyone a week later.

## Before we start

- The old checkout stays one switch away.
- Support has read the [help page](https://example.com/help).
- Every payment provider has taken a test order.

## Who sees it

| Day | People | What we watch |
| --- | --- | --- |
| Monday | 5% | Failed payments |
| Thursday | 25% | Time to pay |
| Next Monday | Everyone | Support messages |

> If failed payments go over 2%, we turn it off and look.
`;

const DIAGRAM = `flowchart TD
  A[Basket] --> B[Delivery]
  B --> C[Payment]
  C -->|Taken| D[Order placed]
  C -->|Refused| B
`;

const CONTENT: Record<string, string> = {
  // design-tokens-allow: the same page's own button.
  "checkout@3": page(
    `<h3>Contact</h3>${field("Email")}<h3>Deliver to</h3>${field("Full name")}${field("Street")}${field("City")}<h3>Pay with</h3>${field("Card number")}${field("Expiry date")}<button style="width:100%;padding:14px;border:0;border-radius:8px;background:#3a4bd8;color:#fff;font:inherit">Pay $48.00</button>`,
  ),
  "checkout@2": page(`<h3>Deliver to</h3>${field("Full name")}${field("Street")}<h3>Pay with</h3>${field("Card number")}<button>Pay</button>`),
  "checkout@1": page(`<h3>Pay with</h3>${field("Card number")}<h3>Deliver to</h3>${field("Street")}<button>Next</button>`),
  "launch-plan@1": DOCUMENT,
  "order-flow@1": DIAGRAM,
};

/** What the project Storefront's own agent and one of its threads made (`fakeConversations.ts`), out of the same ones. */
const MADE_BY: Record<string, readonly string[]> = {
  [ARTIFACTS_CHAT.agentId]: FAKE_ARTIFACTS.map(({ id }) => id),
  "agent-mockup": ["launch-plan"],
  "thread-checkout": ["checkout"],
};
const ownsThem = (key: { agentId: string }) => key.agentId in MADE_BY;

export const fakeArtifactsApi = (picture: string): ArtifactsApi => ({
  follow(key, onArtifacts) {
    onArtifacts(FAKE_ARTIFACTS.filter(({ id }) => MADE_BY[key.agentId]?.includes(id)));
    return () => undefined;
  },
  async read(key, artifactId, version) {
    if (ownsThem(key) && artifactId === "basket") return { ok: true, text: "", uri: picture };
    const text = ownsThem(key) ? CONTENT[`${artifactId}@${version}`] : undefined;
    return text === undefined ? { ok: false, gone: true, message: "" } : { ok: true, text };
  },
  async subagents(key) {
    if (!ownsThem(key)) return [];
    const { workspaceId } = ARTIFACTS_CHAT;
    return [{ workspaceId, ...ARTIFACTS_SUBAGENT, task: "Check the tax", status: "working", startedAt: at(4), providerId: "codex-agent", modelId: "gpt-5", readOnly: false }];
  },
});
