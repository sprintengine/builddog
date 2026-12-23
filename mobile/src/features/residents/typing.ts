import { COMPUTER_INPUT_MAX_TEXT, type ComputerInput } from "../../../../packages/studio-protocol/src/public";

// What the phone's keyboard types, as the page is sent it. A phone's keyboard
// does not report keys: it changes the words in a field, and may change several
// at once, as when it corrects a word or fills in a code. So the phone keeps a
// field that nobody sees, compares its words before and after, and sends the
// difference: backspaces for what went, and text for what came.

/** One key, pressed and let go. */
export function keyPress(key: "Backspace" | "Enter"): ComputerInput[] {
  return [
    { kind: "key", type: "down", key, code: key },
    { kind: "key", type: "up", key, code: key },
  ];
}

/** What to send for a change of the hidden field's words. */
export function typed(before: string, after: string): ComputerInput[] {
  // By whole characters, so that an emoji is never cut in two.
  const was = Array.from(before);
  const is = Array.from(after);
  let same = 0;
  while (same < was.length && same < is.length && was[same] === is[same]) same += 1;
  // not-copy: the name of a key that the page is sent.
  const events = was.slice(same).flatMap(() => keyPress("Backspace"));
  let text = "";
  for (const character of is.slice(same)) {
    if (text.length + character.length > COMPUTER_INPUT_MAX_TEXT) {
      events.push({ kind: "text", text });
      text = "";
    }
    text += character;
  }
  if (text) events.push({ kind: "text", text });
  return events;
}
