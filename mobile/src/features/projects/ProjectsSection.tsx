import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { copy } from "../../../../src/shared/copy";
import { projectDeleteWords, projectIsWorking } from "../../../../src/shared/project-state";
import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { CloseIcon, iconSize, MachineGlyph, PencilIcon, PlusIcon, RemoteMachineGlyph } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { useToast } from "../../components/Toast";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { WorkingMark } from "../../components/WorkingMark";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "../conversations/ChatsContext";
import { projectKey, projectLine, projectNeedsYou, projectSpoken, type PhoneProject } from "./phoneProjects";
import { ProjectTile } from "./ProjectTile";

const words = copy.projects;
const phoneWords = copy.phone.projects;
/** The tile beside a row's two lines. */
const TILE = 40;

/**
 * The person's projects, above their chats: a row for each, whichever machine
 * keeps it. A project's chat is behind its row and in no list of chats, so the
 * row says what a chat's row would. A long press changes or deletes one.
 */
export function ProjectsSection({
  projects,
  nameMachines,
  onOpen,
  onEdit,
  onNew,
}: {
  projects: readonly PhoneProject[];
  /** The phone lists more than one machine, so each row says which it is on. */
  nameMachines: boolean;
  onOpen: (project: PhoneProject) => void;
  onEdit: (project: PhoneProject) => void;
  /** Absent where no server takes a new project, and while the list is searched. */
  onNew?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const { deleteProject } = useChats();
  const [picked, setPicked] = useState<PhoneProject | null>(null);
  // Kept while its question slides away, so the question does not lose its name.
  const [deleting, setDeleting] = useState<PhoneProject | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const handoff = useSheetHandoff();

  const remove = async (project: PhoneProject) => {
    if (removing) return;
    setRemoving(true);
    setProblem(null);
    const answer = await deleteProject(project);
    setRemoving(false);
    if (!answer.ok) return setProblem(answer.message ?? words.couldNotDelete(project.name));
    setAsking(false);
    toast.show(phoneWords.deleted(project.name), "success");
  };

  return (
    <View>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={styles.headText}>
          {words.projects}
        </Text>
        {onNew ? (
          <CircleButton
            icon={<PlusIcon size={iconSize.md} tone="textMuted" />}
            label={words.newProject}
            onPress={onNew}
            variant="quiet"
          />
        ) : null}
      </View>
      <View style={styles.rows}>
        {projects.map((project) => {
          const waits = projectNeedsYou(project);
          const working = projectIsWorking(project.work, project.lastKnown === true);
          // A server that can't be asked can't be told either.
          const more = project.lastKnown ? undefined : () => setPicked(project);
          return (
            <Pressable
              // The row speaks as one element, so what its long press opens is offered as its action.
              accessibilityActions={more ? [{ name: "more", label: words.actionsFor(project.name) }] : undefined}
              accessibilityLabel={projectSpoken(project, nameMachines ? project.machineName : null)}
              accessibilityRole="button"
              key={projectKey(project)}
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "more") more?.();
              }}
              onLongPress={more}
              onPress={() => onOpen(project)}
              style={({ pressed }) => [styles.row, waits ? styles.waits : null, pressed ? styles.pressed : null]}
            >
              <ProjectTile glyph={project.glyph} hue={project.hue} size={TILE} />
              <View style={styles.text}>
                <Text numberOfLines={1} style={[styles.name, waits ? styles.nameWaits : null]}>
                  {project.name}
                </Text>
                <View style={styles.line}>
                  {nameMachines ? (
                    <>
                      {project.machineMark ? (
                        <MachineGlyph
                          colour={project.machineMark.colour}
                          ink={colors.textSubtle}
                          kind={project.machineMark.kind}
                          size={iconSize.xs}
                        />
                      ) : (
                        <RemoteMachineGlyph size={iconSize.xs} />
                      )}
                      <Text numberOfLines={1} style={[styles.meta, styles.machine]}>
                        {project.machineName}
                      </Text>
                    </>
                  ) : null}
                  <Text numberOfLines={1} style={[styles.meta, waits ? styles.metaWaits : null]}>
                    {projectLine(project)}
                  </Text>
                  {working ? <WorkingMark size={12} /> : null}
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>

      <BottomSheet
        onClose={() => setPicked(null)}
        onDismiss={handoff.onDismiss}
        title={picked?.name ?? words.project}
        visible={picked !== null}
      >
        <SheetOption
          icon={<PencilIcon size={iconSize.sm} />}
          label={words.edit}
          onPress={() => {
            const project = picked;
            setPicked(null);
            if (project) handoff.after(() => onEdit(project));
          }}
        />
        <SheetOption
          danger
          icon={<CloseIcon size={iconSize.sm} />}
          label={words.delete}
          onPress={() => {
            const project = picked;
            setPicked(null);
            setDeleting(project);
            setProblem(null);
            handoff.after(() => setAsking(true));
          }}
        />
      </BottomSheet>
      <ConfirmSheet
        body={deleting ? projectDeleteWords(deleting) : ""}
        busy={removing}
        busyLabel={words.deleting}
        confirm={words.deleteConfirm}
        error={problem}
        onCancel={() => setAsking(false)}
        onConfirm={() => deleting && void remove(deleting)}
        title={words.deleteTitle(deleting?.name ?? "")}
        visible={asking}
      />
    </View>
  );
}

const createStyles = ({ colors, painting }: Theme) =>
  StyleSheet.create({
    head: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingLeft: space.lg,
    },
    headText: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textSubtle },
    rows: { gap: space["2xs"] },
    // A chat row's own surface, so that the two lists read as one.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.lg,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderColor: "transparent",
    },
    waits: { backgroundColor: painting?.needsInput ?? colors.toneWarnSoft, borderColor: colors.toneWarn },
    pressed: { backgroundColor: colors.bgHover },
    text: { flex: 1, minWidth: 0, gap: space["3xs"] },
    name: {
      fontSize: 16,
      lineHeight: 21,
      fontWeight: fontWeight.emphasis,
      letterSpacing: -0.2,
      color: colors.textPrimary,
    },
    nameWaits: { color: colors.toneWarn },
    line: { flexDirection: "row", alignItems: "center", gap: space.sm, minWidth: 0 },
    meta: { ...typography.meta, flexShrink: 1, color: colors.textMuted },
    machine: { maxWidth: "40%", color: colors.textSubtle },
    metaWaits: { color: colors.toneWarn, fontWeight: fontWeight.medium },
  });
