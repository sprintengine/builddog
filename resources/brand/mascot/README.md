# Build Dog mascot

The pixel mascot uses the swept-back ear and short muzzle of the
[BuildDog mark](https://builddog.dev/brand/lockup-mono-on-light.svg). The
front-facing pose looks toward the person, and the profile looks toward the
dog's activity.

## Conversation and coding

| Asset               | When to show it                                                                           | Playback       |
| ------------------- | ----------------------------------------------------------------------------------------- | -------------- |
| `portrait`          | Side-pane entry to the dog's chat. Use the still by default and play the blink on demand. | Once, 550 ms   |
| `waiting-for-input` | Ready for a prompt or reply. The dog faces the person and blinks.                         | Loop           |
| `working`           | A turn is in progress and the client only knows that the agent is busy.                   | Loop           |
| `studying`          | The agent is reading or reviewing something.                                              | Loop           |
| `typing`            | The agent is writing or coding.                                                           | Loop           |
| `searching`         | The agent is searching.                                                                   | Loop           |
| `speak`             | The dog has something to say. The illustrated bubble is an empty speech glyph.            | Loop           |
| `celebrate`         | The checks passed. The dog hops and a check appears.                                      | Once, 860 ms   |
| `test-failed`       | A check failed. The dog gives a curious look with a question mark.                        | Once, 1,200 ms |

## Pet activities

| Asset                    | When to show it                                                     | Playback       |
| ------------------------ | ------------------------------------------------------------------- | -------------- |
| `pet-reaction`           | The person pets the dog. It smiles and a heart appears.             | Once, 1,075 ms |
| `eat`                    | The person feeds the dog. It dips to the bowl, chews, and looks up. | Once, 1,035 ms |
| `walk-east`, `walk-west` | Walk along the bottom of the pane.                                  | Loop           |
| `run-{direction}`        | Run toward a destination. All eight compass headings are available. | Loop           |
| `pick-up-ball`           | The dog reaches down and lifts the ball.                            | Once, 870 ms   |
| `carry-ball`             | The dog runs back with the ball.                                    | Loop           |
| `tail-chase`             | Playful idle animation.                                             | Loop           |
| `sleep`                  | The dog curls up and breathes while idle.                           | Loop           |

`ball.png` is a separate 5 × 5 sprite for the thrown ball. For fetch, move
the dog toward the ball while playing the run clip that matches the
direction of travel. The run clips cycle the paws in place, so the client
controls the distance and speed. On arrival, use the pickup pose facing the
ball. The illustrated ball starts centered at pixel (17, 15) of the
right-facing pickup frame. Hide the separate ball at that point and play
the pickup once. Use `carry-ball` on the return. The pickup and carry assets
face right and can be flipped horizontally to face left.

## Side-pane handoff

- Use the transparent `portrait-16.png` at a native 16 px slot or
  `portrait.png` at 20 px. Put it inside the app's normal button with an
  accessible name such as “Open Dog chat.” Activation should create the
  dedicated conversation on first use and focus the same conversation on
  later clicks. Keep the saved conversation address on the owning
  environment so the conversation can be reopened after a restart.
- Reuse the app's [new-chat path](../../../docs/feature-map.md#chats-and-conversations) and
  [environment-aware launch code](../../../src/renderer/src/studio/environmentDiscovery.ts).
  Launch with the managed BuildDog MCP connection for the selected
  environment. Use the normal gateway discovery, scopes, and approvals for
  capabilities offered by that environment and paired machines.
- Use [`conversation.read` and `conversation.wait`](../../../src/main/automation/conversation-chat-tools.ts)
  to read a chat's state or wait for a turn. Use
  [`agent.status`](../../../src/main/automation/automation-tools.ts) when a
  launched agent reports a change. The same gateway exposes
  `conversation.send` and `agent.launch` for orchestration through the
  session's permissions.
- Show actual chat messages and status in native UI. Use `speak` as a
  visual cue and pick the activity from real agent events. For example,
  choose `celebrate` on a passing check and `test-failed` on a failed check.

## File formats

Each animation has a transparent 80 × 80 WebP and a matching 20 × 20 PNG for
a still or reduced-motion display. The looping clips use the first frame as
the still. Some one-shot clips use a frame that shows the reaction clearly.
Keep the display bounds steady when switching clips and use nearest-neighbor
scaling. At the end of a one-shot reaction, restore the latest agent or pet
state. It may have changed during playback.

`sprites.png` contains 20 × 20 cells. In `sprites.json`, each animation has
a zero-based row, one duration in milliseconds per frame, and a loop flag.
Read columns from zero and stop after the last duration in that row. The
atlas supports deterministic playback from frame zero on repeated actions.

The mascot started with Image Gen. The animation frames were redrawn on a
20 × 20 pixel grid.
