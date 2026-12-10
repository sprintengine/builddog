# Build Dog mascot

The pixel mascot uses the swept-back ear and short muzzle of the
[BuildDog mark](https://builddog.dev/brand/lockup-mono-on-light.svg). The
front-facing pose is used when the mascot is looking at the person.

| Asset               | When to show it                                                         | Playback       |
| ------------------- | ----------------------------------------------------------------------- | -------------- |
| `waiting-for-input` | Ready for a prompt or reply. The dog faces the person and blinks.       | Loop           |
| `working`           | A turn is in progress and the client only knows that the agent is busy. | Loop           |
| `studying`          | The agent is reading or reviewing something.                            | Loop           |
| `typing`            | The agent is writing or coding.                                         | Loop           |
| `searching`         | The agent is searching.                                                 | Loop           |
| `tail-chase`        | Optional playful idle animation.                                        | Loop           |
| `pet-reaction`      | Play once when the person pets the dog. It smiles and a heart appears.  | Once, 1,075 ms |

Each asset has an 80 × 80 transparent animated WebP and a matching 20 × 20
still PNG. For reduced motion, show the PNG for the active state. The pet
reaction PNG shows the smile and heart. At the end of the transient
reaction, restore the latest agent state, which may have changed during
playback. Use the atlas if you need deterministic replay from frame zero on
repeated interactions. Use nearest-neighbor scaling to keep the pixels
crisp. Keep the display bounds steady when switching states.

`sprites.png` contains 20 × 20 cells. In `sprites.json`, each state has a
zero-based row, one duration in milliseconds per frame, and a loop flag.
Read columns from zero and stop after the last duration in that row. The
column-zero frame supplies the matching PNG for each looping state. The
reaction PNG uses a frame from the middle of the one-shot animation.

The mascot started with Image Gen. The animation frames were redrawn on a
20 × 20 pixel grid.
