import { useCallback, useEffect, useState } from "react";
import { Pressable } from "react-native";

import { DOG_SLEEP_AFTER_MS, dogMoodOf, type TranscriptEntry } from "../../../../packages/conversation-timeline/src/public";
import { copy } from "../../../../src/shared/copy";
import { DogFigure, type DogClip } from "./DogFigure";

// Dog at the foot of his own chat, as the desktop draws him there
// (src/renderer/src/components/dog/ChatDog.tsx). He does what the agent does,
// by the rule that the desktop reads too (`dogMoodOf`), falls asleep when the
// chat has been quiet for a while, and smiles when he is petted. Pressing him
// pets him and does nothing else: he is company, not a control.

/** How wide he is, in points: the desktop's `TRANSCRIPT_DOG_SIZE`. */
const SIZE = 34;

export function ChatDog({
  activeTurn,
  awaitingApproval,
  entries,
  backgroundAgents,
  size = SIZE,
}: {
  activeTurn: boolean;
  awaitingApproval: boolean;
  entries: readonly TranscriptEntry[];
  /** Background subagents that are still running after the turn ended. */
  backgroundAgents?: number;
  /** How wide he is, in points; New chat draws him larger. */
  size?: number;
}) {
  const mood = dogMoodOf({ activeTurn, awaitingApproval, entries, backgroundAgents });
  const [asleep, setAsleep] = useState(false);
  // Each pet is counted, so a second pet during the first plays the smile
  // again from its start.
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
      <DogFigure key={petting ? `pet-${pets}` : "mood"} clip={clip} size={size} onClipEnd={petted} />
    </Pressable>
  );
}
