import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";

import sheet from "../../assets/brand/dog-sprites.png";
import atlas from "../../../../resources/brand/mascot/sprites.json";
import { useReducedMotion } from "../../components/motion";
import { DOG_SLEEP_AFTER_MS, dogMoodOf, type DogMood, type TranscriptEntry } from "../../../../packages/conversation-timeline/src/public";
import { copy } from "../../../../src/shared/copy";

// Dog at the foot of his own chat, as the desktop draws him there
// (src/renderer/src/components/dog/ChatDog.tsx). He does what the agent does,
// by the rule that the desktop reads too (`dogMoodOf`), falls asleep when the
// chat has been quiet for a while, and smiles when he is petted. Pressing him
// pets him and does nothing else: he is company, not a control.
//
// He is drawn from the brand kit's sprite sheet, which the brand generator
// scales for the phone with each of its pixels 2pt square
// (`dog-sprites{,@2x,@3x}.png`), so the phone draws it at its own size and
// every pixel stays a crisp square. The frame timings are the kit's own
// (`resources/brand/mascot/sprites.json`).

type DogClip = DogMood | "sleep" | "pet-reaction";

/** Points per pixel of the sheet, which the generator scaled it by. */
const SCALE = 2;
const CELL = atlas.frameWidth * SCALE;
const STATES: Record<string, { row: number; durationsMs: readonly number[]; loop: boolean }> = atlas.states;
const COLUMNS = Math.max(...Object.values(STATES).map((state) => state.durationsMs.length));
const ROWS = Math.max(...Object.values(STATES).map((state) => state.row)) + 1;

/**
 * The frame that stands still for a clip when the person asks for less motion:
 * the kit's still picture for it. A loop's still is its first frame, and the
 * pet reaction's is its third, where the smile is widest.
 */
const STILL_FRAME: Partial<Record<DogClip, number>> = { "pet-reaction": 2 };

export function ChatDog({
  activeTurn,
  awaitingApproval,
  entries,
  backgroundAgents,
}: {
  activeTurn: boolean;
  awaitingApproval: boolean;
  entries: readonly TranscriptEntry[];
  /** Background subagents that are still running after the turn ended. */
  backgroundAgents?: number;
}) {
  const mood = dogMoodOf({ activeTurn, awaitingApproval, entries, backgroundAgents });
  const [asleep, setAsleep] = useState(false);
  // Each pet is counted, so a second pet during the first plays the smile
  // again from its first frame.
  const [pets, setPets] = useState(0);
  const [petting, setPetting] = useState(false);

  // He wakes as soon as anything happens, and the quiet starts over.
  useEffect(() => {
    setAsleep(false);
    if (mood !== "waiting-for-input") return;
    const timer = setTimeout(() => setAsleep(true), DOG_SLEEP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [mood, pets]);

  const petted = useCallback(() => setPetting(false), []);
  const clip: DogClip = petting ? "pet-reaction" : asleep ? "sleep" : mood;
  return (
    <Pressable
      accessibilityLabel={copy.dog.chatDog.petDog}
      accessibilityRole="button"
      onPress={() => {
        setPets((count) => count + 1);
        setPetting(true);
      }}
    >
      <DogSprite key={petting ? `pet-${pets}` : "mood"} clip={clip} onClipEnd={petted} />
    </Pressable>
  );
}

/**
 * One clip of the sheet, played from its first frame. A loop runs until the
 * clip changes; a one-shot clip calls `onClipEnd` after its last frame. With
 * less motion asked for, the clip's still frame stands, and a one-shot clip
 * still ends after its own length.
 */
function DogSprite({ clip, onClipEnd }: { clip: DogClip; onClipEnd: () => void }) {
  const reduced = useReducedMotion();
  const state = STATES[clip]!;
  const [shown, setShown] = useState<{ clip: DogClip; frame: number }>({ clip, frame: 0 });

  useEffect(() => {
    const { durationsMs, loop } = state;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setShown({ clip, frame: 0 });
    if (reduced) {
      if (!loop) timer = setTimeout(onClipEnd, durationsMs.reduce((sum, ms) => sum + ms, 0));
      return () => clearTimeout(timer);
    }
    let frame = 0;
    const step = () => {
      timer = setTimeout(() => {
        frame += 1;
        if (frame >= durationsMs.length) {
          if (!loop) {
            onClipEnd();
            return;
          }
          frame = 0;
        }
        setShown({ clip, frame });
        step();
      }, durationsMs[frame]);
    };
    step();
    return () => clearTimeout(timer);
  }, [clip, state, reduced, onClipEnd]);

  // The first drawing after the clip changes shows the new clip's first frame,
  // not the old clip's frame number read on the new row.
  const column = reduced ? (STILL_FRAME[clip] ?? 0) : shown.clip === clip ? shown.frame : 0;
  return (
    <View style={styles.cell}>
      <Image
        source={sheet}
        style={[styles.sheet, { left: -column * CELL, top: -state.row * CELL }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {
    width: CELL,
    height: CELL,
    overflow: "hidden",
  },
  sheet: {
    position: "absolute",
    width: COLUMNS * CELL,
    height: ROWS * CELL,
  },
});
