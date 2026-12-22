import { useState } from "react";

import { openDogChat } from "../../api/dogChat";
import type { MobileSession } from "../../api/types";
import { CircleButton } from "../../components/CircleButton";
import { iconSize } from "../../components/glyphs/Glyph";
import { useToast } from "../../components/Toast";
import { useTheme } from "../../theme/ThemeProvider";
import type { ConversationTarget } from "../conversations/conversationLogic";
import { copy } from "../../../../src/shared/copy";
import { DogGlyph } from "./DogFigure";
import { useDogOn } from "./useDogOn";

// Dog's face in the chat list's top bar: the way into his chat, as his face on
// the desktop's app rail is. He is not a row in the list, since he is not one
// of the conversations. The phone looks at one desktop at a time for what is
// about a desktop rather than a chat (Settings ▸ Desktops picks it, and the
// Web screen and the bell's desktop name follow it), so this opens the Dog of
// that desktop.
//
// It is drawn only while that desktop serves Dog, this phone is its owner's own
// device there, and Dog is turned on there; otherwise there is nothing to
// press (`useDogOn`). A press asks the desktop for his chat,
// which it makes the first time, and opens it in the phone's own chat screen.

export function DogButton({
  session,
  onOpen,
}: {
  /** The desktop that the phone is looking at; null for none. */
  session: MobileSession | null;
  onOpen: (target: ConversationTarget) => void;
}) {
  const toast = useToast();
  const { colors } = useTheme();
  const usable = session && session.status !== "revoked" && !session.container ? session : null;
  const on = useDogOn(session);
  const [opening, setOpening] = useState(false);

  if (!usable || !on) return null;

  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const result = await openDogChat(usable);
      if (result.ok && result.data) onOpen({ deviceId: usable.deviceId, thread: result.data });
      else toast.show({ title: copy.phone.dog.dogButton.dogsChatDidNotOpen, message: result.message, tone: "error" });
    } finally {
      setOpening(false);
    }
  };

  return (
    <CircleButton
      active={opening}
      icon={<DogGlyph size={iconSize.lg} color={colors.textPrimary} />}
      label={copy.phone.dog.dogButton.dog}
      onPress={() => void open()}
    />
  );
}
