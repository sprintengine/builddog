import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { dogOffered, openDogChat, watchDogOn } from "../../api/dogChat";
import { desktopStudio, desktopWelcome, onDesktopWelcome, studioTargetOf, type DesktopTarget } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { CircleButton } from "../../components/CircleButton";
import { iconSize } from "../../components/glyphs/Glyph";
import { useToast } from "../../components/Toast";
import { useTheme } from "../../theme/ThemeProvider";
import type { ConversationTarget } from "../conversations/conversationLogic";
import { copy } from "../../../../src/shared/copy";
import { DogGlyph } from "./DogFigure";

// Dog's face in the chat list's top bar: the way into his chat, as his face on
// the desktop's app rail is. He is not a row in the list, since he is not one
// of the conversations. The phone looks at one desktop at a time for what is
// about a desktop rather than a chat (Settings ▸ Desktops picks it, and the
// Web screen and the bell's desktop name follow it), so this opens the Dog of
// that desktop.
//
// It is drawn only while that desktop serves Dog, this phone is its owner's own
// device there, and Dog is turned on there; otherwise there is nothing to
// press (`dogOffered`, `watchDogOn`). A press asks the desktop for his chat,
// which it makes the first time, and opens it in the phone's own chat screen.

/** Whether the desktop's Studio, by its latest welcome, offers Dog to this pairing. */
function useDogOffered(target: DesktopTarget | null): boolean {
  const baseUrl = target?.baseUrl;
  const deviceToken = target?.deviceToken;
  // Kept for the desktop, so that each drawing does not subscribe again.
  const studio = useMemo(
    () => (baseUrl !== undefined && deviceToken !== undefined ? studioTargetOf({ baseUrl, deviceToken }) : null),
    [baseUrl, deviceToken],
  );
  const subscribe = useCallback(
    (changed: () => void) => (studio ? onDesktopWelcome(studio, changed) : () => {}),
    [studio],
  );
  const welcome = useSyncExternalStore(subscribe, () => (studio ? desktopWelcome(studio) : null));
  useEffect(() => {
    if (baseUrl === undefined || deviceToken === undefined || welcome) return;
    // Only to hear its welcome: a desktop that cannot be reached shows no Dog.
    desktopStudio(studioTargetOf({ baseUrl, deviceToken })).catch(() => undefined);
  }, [baseUrl, deviceToken, welcome]);
  return dogOffered(welcome);
}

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
  const offered = useDogOffered(usable);
  const baseUrl = usable?.baseUrl;
  const deviceToken = usable?.deviceToken;
  const [on, setOn] = useState(false);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    setOn(false);
    if (!offered || baseUrl === undefined || deviceToken === undefined) return;
    return watchDogOn({ baseUrl, deviceToken }, setOn);
  }, [offered, baseUrl, deviceToken]);

  if (!usable || !offered || !on) return null;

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
