import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { StudioProjectRoutine } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { nextRunWords } from "../../api/scheduledAgents";
import { BottomSheet } from "../../components/BottomSheet";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { CloseIcon, iconSize, ScheduleIcon } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { hitTargetMin, space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "../conversations/ChatsContext";
import { projectRoutineLine, type PhoneProject } from "./phoneProjects";

// What a project does at set times: rows for its sheet, and the two sheets that
// a row leads to. The project's agent makes and changes routines when it is
// asked to; here a person pauses or deletes one, as in the desktop's card
// (`ProjectRoutines.tsx`).

const words = copy.projects.routines;
const shared = copy.phone.residents.routines;

export function ProjectRoutineRows({
  project,
  onPick,
}: {
  project: PhoneProject;
  onPick: (routine: StudioProjectRoutine) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const now = useNow(false);
  const off = useChats().schedulesOff(project.deviceId);
  if (!project.routines?.length) return null;
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.heading}>
        {words.title}
      </Text>
      {off ? <Text style={styles.line}>{off}</Text> : null}
      {project.routines.map((routine) => (
        <Pressable
          accessibilityRole="button"
          // A server that can't be asked can't be told either.
          disabled={project.lastKnown}
          key={routine.id}
          onPress={() => onPick(routine)}
          style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
        >
          <ScheduleIcon size={iconSize.md} tone="textMuted" />
          <View style={styles.words}>
            <Text numberOfLines={1} style={styles.name}>
              {routine.title}
            </Text>
            <Text numberOfLines={2} style={styles.line}>
              {projectRoutineLine(routine, nextRunWords(routine.nextAt, now))}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** What can be done to the routine that was pressed. It opens once the project's own sheet has gone. */
export function ProjectRoutineSheets({
  project,
  picked,
  onClose,
}: {
  project: PhoneProject;
  picked: StudioProjectRoutine | null;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const handoff = useSheetHandoff();
  const { pauseProjectRoutine, deleteProjectRoutine, schedulesOff } = useChats();
  // One that is paused stays paused where that machine's policy lets nothing run at a set time.
  const mayResume = schedulesOff(project.deviceId) === null;
  // Kept while its question slides away, so the question does not lose its name.
  const [deleting, setDeleting] = useState<StudioProjectRoutine | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const pause = async (routine: StudioProjectRoutine) => {
    onClose();
    const paused = routine.pausedAt === null;
    const answer = await pauseProjectRoutine(project, routine.id, paused);
    if (answer.ok) toast.show(paused ? shared.pausedNow : shared.resumedNow, "success");
    else toast.show({ title: shared.notDone, message: answer.message, tone: "error" });
  };
  const remove = async (routine: StudioProjectRoutine) => {
    if (removing) return;
    setRemoving(true);
    setProblem(null);
    const answer = await deleteProjectRoutine(project, routine.id);
    setRemoving(false);
    if (!answer.ok) return setProblem(answer.message ?? shared.notDone);
    setAsking(false);
    toast.show(shared.deleted, "success");
  };
  return (
    <>
      <BottomSheet onClose={onClose} onDismiss={handoff.onDismiss} title={picked?.title ?? words.title} visible={picked !== null}>
        {picked ? (
          <>
            <Text style={styles.about}>{picked.about}</Text>
            {picked.pausedAt === null || mayResume ? (
              <SheetOption
                icon={<ScheduleIcon size={iconSize.sm} />}
                label={picked.pausedAt === null ? shared.pause : shared.resume}
                onPress={() => void pause(picked)}
              />
            ) : null}
            <SheetOption
              danger
              icon={<CloseIcon size={iconSize.sm} />}
              label={shared.delete}
              onPress={() => {
                onClose();
                setDeleting(picked);
                setProblem(null);
                handoff.after(() => setAsking(true));
              }}
            />
          </>
        ) : null}
      </BottomSheet>
      <ConfirmSheet
        body={deleting?.title ?? ""}
        busy={removing}
        busyLabel={shared.deleting}
        confirm={shared.delete}
        error={problem}
        onCancel={() => setAsking(false)}
        onConfirm={() => deleting && void remove(deleting)}
        title={shared.deleteSure}
        visible={asking}
      />
    </>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    group: { gap: space["2xs"], paddingBottom: space.md },
    heading: { ...typography.meta, color: colors.textSubtle },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: hitTargetMin, paddingVertical: space["2xs"] },
    pressed: { opacity: 0.6 },
    words: { flex: 1, minWidth: 0 },
    name: { ...typography.body, color: colors.textPrimary },
    line: { ...typography.meta, color: colors.textMuted },
    about: { ...typography.body, color: colors.textMuted, paddingBottom: space.sm },
  });
