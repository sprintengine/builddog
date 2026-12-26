import { useState } from "react";
import { useNavigation, usePreventRemove, type NavigationAction } from "@react-navigation/native";

import { copy } from "../../../src/shared/copy";
import { ConfirmSheet } from "./ConfirmSheet";
import { useSheetHandoff } from "./useSheetHandoff";

/**
 * Asks before a screen with unsaved edits is left, whichever way it is left:
 * the round button, the system back or the swipe. Leaving used to drop them
 * without a word. `dirty` is false again before the screen closes itself after
 * a save.
 */
export function LeaveQuestion({ dirty }: { dirty: boolean }) {
  const words = copy.phone.components.leaveQuestion;
  const navigation = useNavigation();
  const [leaving, setLeaving] = useState<NavigationAction | null>(null);
  const [agreed, setAgreed] = useState(false);
  const handoff = useSheetHandoff();
  usePreventRemove(dirty && !agreed, ({ data }) => setLeaving(data.action));
  return (
    <ConfirmSheet
      body={words.body}
      cancel={words.stay}
      confirm={words.leave}
      onCancel={() => setLeaving(null)}
      onConfirm={() => {
        const action = leaving;
        setAgreed(true);
        setLeaving(null);
        if (action) handoff.after(() => setTimeout(() => navigation.dispatch(action), 0));
      }}
      onDismiss={handoff.onDismiss}
      title={words.title}
      visible={leaving !== null}
    />
  );
}
