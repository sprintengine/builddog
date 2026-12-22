import { SettingsCard, SettingsChoice } from "../../components/SettingsRow";
import { useChatPref } from "../../storage/chatPrefs";
import { dictationChoiceOffered, dictationChoiceShown } from "./machineDictationLogic";
import { useSpeechDesktops } from "./useDesktopSpeech";
import type { DictationDesktop } from "./useMachineDictation";
import { copy } from "../../../../src/shared/copy";

/**
 * Where the microphone turns speech into text, as two rows with a check: on
 * this phone, with its own recogniser, or on the desktop that runs the chat,
 * with a speech provider that an extension there contributes. The second row
 * names the paired desktops that offer one. Nothing is shown until one does,
 * since there is then nothing to choose, unless the desktop is already
 * chosen, so that the phone can be chosen again.
 */
export function DictationChoice({ desktops }: { desktops: readonly DictationDesktop[] }) {
  const [choice, setChoice] = useChatPref("dictation");
  const offering = useSpeechDesktops(desktops);
  if (!dictationChoiceOffered(choice, offering.length)) return null;
  const shown = dictationChoiceShown(choice, offering.length);
  const words = copy.phone.dictation.dictationChoice;
  return (
    <SettingsCard>
      <SettingsChoice
        accessibilityLabel={words.onThisPhone}
        label={words.onThisPhone}
        onPress={() => setChoice("phone")}
        selected={shown === "phone"}
      />
      <SettingsChoice
        accessibilityLabel={words.onTheChatsDesktop}
        label={words.onTheChatsDesktop}
        onPress={() => setChoice("machine")}
        selected={shown === "machine"}
        {...(offering.length ? { sub: offering.join(", ") } : {})}
      />
    </SettingsCard>
  );
}
