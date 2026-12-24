import { useCallback, useEffect, useState } from "react";
import { Pressable } from "react-native";

import { DOG_SLEEP_AFTER_MS, dogMoodOf, type TranscriptEntry } from "../../../../packages/conversation-timeline/src/public";
import type { ResidentLook } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import type { DogClip } from "../dog/clipMotion";
import { ResidentFigure } from "./ResidentFigure";

// One of the person's agents at the foot of its own chat, as the desktop seats
// it there (src/renderer/src/components/dog/ChatDog.tsx). It moves by the rule
// that the desktop reads too (`dogMoodOf`), falls asleep when the chat has been
// quiet for a while, and smiles when it is petted. Pressing it pets it and does
// nothing else: it is company, not a control.

/** How wide it is, in points. */
const SIZE = 52;

export function ResidentInChat({
  activeTurn,
  awaitingApproval,
  entries,
  backgroundAgents,
  resident,
}: {
  activeTurn: boolean;
  awaitingApproval: boolean;
  entries: readonly TranscriptEntry[];
  /** Background subagents that are still running after the turn ended. */
  backgroundAgents?: number;
  resident: { name: string; look: ResidentLook };
}) {
  const mood = dogMoodOf({ activeTurn, awaitingApproval, entries, backgroundAgents });
  const [asleep, setAsleep] = useState(false);
  // Each pet is counted, so a second pet during the first plays the smile
  // again from its start.
  const [pets, setPets] = useState(0);
  const [petting, setPetting] = useState(false);

  // It wakes as soon as anything happens, and the quiet starts over.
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
      accessibilityLabel={copy.phone.residents.chat.pet(resident.name)}
      accessibilityRole="button"
      onPress={() => {
        setPets((count) => count + 1);
        setPetting(true);
      }}
    >
      <ResidentFigure key={petting ? `pet-${pets}` : "mood"} clip={clip} look={resident.look} size={SIZE} onClipEnd={petted} />
    </Pressable>
  );
}
