import { useCallback, useEffect } from "react";

import { useChatPref } from "../../storage/chatPrefs";
import { dictationPlaceholder } from "./dictationLogic";
import { dictationDestination } from "./machineDictationLogic";
import { useDesktopSpeechOffers } from "./useDesktopSpeech";
import { useDictation } from "./useDictation";
import { useMachineDictation, type DictationDesktop } from "./useMachineDictation";

/**
 * A composer's microphone: the phone's own recogniser (`useDictation`) or the
 * chat's desktop (`useMachineDictation`), as the person chose in Settings, or,
 * until they choose, the desktop whenever it offers a speech provider. Each
 * tap goes where the choice says at that moment, and a dictation that is
 * under way finishes where it began.
 *
 * The phone's recogniser is unchanged: it types into the box as it hears, and
 * the box waits until it is done. Through a desktop, nothing is heard until
 * the desktop answers, so the box stays the person's to type in (`typing`).
 */
export function useComposerDictation(
  desktop: DictationDesktop | null,
  onText: (text: string) => void,
  draft: () => string,
) {
  const phone = useDictation(onText);
  const machine = useMachineDictation(desktop, onText, draft);
  const [choice] = useChatPref("dictation");
  const offers = useDesktopSpeechOffers(desktop);
  const destination = dictationDestination(choice, offers);

  // The phone is chosen now: a recording that the desktop did not write out is let go of.
  const forgetKept = machine.forgetKept;
  useEffect(() => {
    if (destination === "phone" && machine.state === "idle") forgetKept();
  }, [destination, forgetKept, machine.state]);

  const throughDesktop =
    machine.state !== "idle" || (phone.state === "idle" && destination === "machine");
  const live = throughDesktop ? machine : phone;
  const stopPhone = phone.stop;
  const stopMachine = machine.stop;
  const stop = useCallback(() => {
    stopPhone();
    stopMachine();
  }, [stopMachine, stopPhone]);

  return {
    state: live.state,
    /** The words the phone's recogniser is still hearing; none through a desktop. */
    interim: throughDesktop ? "" : phone.interim,
    source: live.source,
    placeholder: dictationPlaceholder(live.state, live.source, throughDesktop ? (desktop?.desktopName ?? null) : null),
    /**
     * Words are on their way from the desktop: it records, or the desktop is
     * writing the recording out. A send is offered then, even with an empty
     * box, and waits for them.
     */
    wordsComing: throughDesktop && (machine.state === "listening" || machine.state === "transcribing"),
    /** Whether the box takes typing now. */
    typing: live.state === "idle" || throughDesktop,
    /** The recording's level and clock, while it records for a desktop. */
    meter: throughDesktop ? machine.meter : null,
    /** A recording that the desktop did not write out waits for the next tap. */
    retry: throughDesktop && machine.retry,
    error: phone.error ?? machine.error,
    /** The error is one that only the phone's Settings can put right. */
    needsSettings: phone.error ? phone.needsSettings : machine.needsSettings,
    errorTone: phone.error ? phone.errorTone : machine.errorTone,
    toggle: live.toggle,
    stop,
    finishForSend: live.finishForSend,
    dismissError: () => {
      phone.dismissError();
      machine.dismissError();
    },
  };
}
