import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import {
  PROJECT_GLYPHS,
  PROJECT_LOOK_HUES,
  projectGlyphShapes,
  projectLookOf,
  surprisingProjectLook,
} from "../../../../packages/conversation-timeline/src/projectLook";
import { STUDIO_PROJECT_NAME_MAX_CHARS } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { changedProjectChoices } from "../../../../src/shared/project-state";
import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";
import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import {
  ChevronIcon,
  FolderGlyph,
  iconSize,
  MachineGlyph,
  PlusIcon,
  RemoteMachineGlyph,
  SkillGlyphDrawing,
} from "../../components/glyphs";
import { useKeyboardCover } from "../../components/KeyboardRoom";
import { LeaveQuestion } from "../../components/LeaveQuestion";
import { Painting } from "../../components/Painting";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { floatingControl, radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { useChats, type ProjectPlace } from "../conversations/ChatsContext";
import { pickableProjects } from "../conversations/conversationListLogic";
import { firstFolder, foldersAfterTap, projectFolders, type PhoneProject } from "./phoneProjects";
import { ProjectTile } from "./ProjectTile";

const words = copy.projects;
const phoneWords = copy.phone.projects;

type Tab = "glyph" | "colour" | "repository";
const TABS: readonly Tab[] = ["glyph", "colour", "repository"];
/** The height of the choices, the same for every tab, so that the card does not jump. */
const CHOICES_HEIGHT = 264;

/**
 * Makes a project, or changes one: its name under its tile, and a card with
 * its glyph, its colour and its repository, over the theme's painting, as the
 * desktop's page has them. Until the person picks, the look is the one that
 * the name gives, on every device. While the keyboard is up the card steps
 * aside, so that the field and the button that finishes are both in view.
 */
export function ProjectMakerScreen({
  editing,
  folder: walkedTo,
  onBack,
  onChooseFolder,
  onDone,
}: {
  /** The one to change; absent to make a new one. */
  editing?: PhoneProject;
  /** A folder that the walk of a machine's folders came back with. */
  folder?: { deviceId: string; path: string };
  onBack: () => void;
  /** Walk a machine's folders for one that the list does not have. */
  onChooseFolder: (place: ProjectPlace) => void;
  onDone: (project: PhoneProject) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const inset = useScreenBottomInset();
  const typing = useKeyboardCover() > 0;
  const { height } = useWindowDimensions();
  const { projectPlaces, recentWorkspaces, createProject, updateProject } = useChats();

  // What the page opened on, which is what a change is told from.
  const [opened] = useState(editing);
  const [name, setName] = useState(editing?.name ?? "");
  const [glyph, setGlyph] = useState<string | null>(editing?.glyph ?? null);
  const [hue, setHue] = useState<number | null>(editing?.hue ?? null);
  const [tab, setTab] = useState<Tab>("glyph");
  const [picked, setPicked] = useState<{ deviceId: string; folders: readonly string[] } | null>(
    editing?.repositories.length ? { deviceId: editing.deviceId, folders: editing.repositories } : null,
  );
  // Most projects work in one repository, and a tap picks it. With this on, a tap adds or takes away.
  const [several, setSeveral] = useState((editing?.repositories.length ?? 0) > 1);
  const [placeId, setPlaceId] = useState<string | null>(editing?.deviceId ?? null);
  const [choosingPlace, setChoosingPlace] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<PhoneProject | null>(null);

  const place =
    projectPlaces.find((entry) => entry.deviceId === placeId) ?? (editing ? { ...editing, folders: false } : projectPlaces[0]);
  const deviceId = place?.deviceId;

  // The machine's folders with chats in them, as New chat lists them.
  const [read, setRead] = useState<{ deviceId: string; workspaces: DesktopWorkspace[] | null } | null>(null);
  const readFolders = useCallback(() => {
    if (!deviceId) return () => undefined;
    let live = true;
    void Promise.resolve(recentWorkspaces(deviceId))
      .catch(() => null)
      .then((answer) => {
        if (live) setRead({ deviceId, workspaces: answer?.ok ? (answer.data ?? []) : null });
      });
    return () => {
      live = false;
    };
  }, [deviceId, recentWorkspaces]);
  useEffect(() => readFolders(), [readFolders]);
  const listing = read?.deviceId === deviceId ? read : null;
  const known = useMemo(() => pickableProjects(listing?.workspaces ?? []), [listing]);
  const firstKnown = editing ? null : firstFolder(known);
  const repositories = picked && picked.deviceId === deviceId ? picked.folders : firstKnown ? [firstKnown] : [];
  const folders = projectFolders(known, repositories);

  // A folder that was walked to is picked once, when the walk comes back.
  const walkedOn = walkedTo?.deviceId;
  const walkedPath = walkedTo?.path;
  const now = useRef({ several, repositories });
  now.current = { several, repositories };
  useEffect(() => {
    if (!walkedOn || !walkedPath) return;
    const has = now.current.repositories;
    setPicked({
      deviceId: walkedOn,
      folders: has.includes(walkedPath) ? has : foldersAfterTap(has, walkedPath, now.current.several),
    });
    setPlaceId(walkedOn);
    setTab("repository");
  }, [walkedOn, walkedPath]);

  const suggested = projectLookOf(name);
  const look = { glyph: glyph ?? suggested.glyph, hue: hue ?? suggested.hue };
  // The one that the project has, or that its name gives, leads the list, and
  // stays there when another is picked.
  const firstGlyph = editing?.glyph ?? suggested.glyph;
  const glyphs = useMemo(
    () => [firstGlyph, ...PROJECT_GLYPHS.map(({ id }) => id).filter((id) => id !== firstGlyph)],
    [firstGlyph],
  );
  const surprise = () => {
    const next = surprisingProjectLook(look, Math.random);
    setGlyph(next.glyph);
    setHue(next.hue);
  };

  const save = async () => {
    if (saving || !deviceId || !name.trim()) return;
    const chosen = { name: name.trim(), ...look, repositories: [...repositories] };
    const changes = editing && opened ? changedProjectChoices(opened, editing, chosen) : null;
    if (editing && changes && Object.keys(changes).length === 0) return setSaved(editing);
    setSaving(true);
    const answer =
      editing && changes
        ? await updateProject(editing, changes)
        : await createProject(deviceId, chosen);
    setSaving(false);
    if (answer.ok && answer.data) setSaved(answer.data);
    else toast.show({ title: words.couldNotSave, message: answer.message, tone: "error" });
  };
  // Left on the next draw, once there is nothing unsaved for Back to ask about.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (saved) done.current(saved);
  }, [saved]);
  const dirty =
    !saved &&
    (name.trim() !== (opened?.name ?? "") ||
      glyph !== (opened?.glyph ?? null) ||
      hue !== (opened?.hue ?? null) ||
      (picked?.folders ?? []).join("\n") !== (opened?.repositories ?? []).join("\n"));

  const tile = typing ? 72 : Math.max(88, Math.min(148, height * 0.17));
  return (
    <ScreenFrame backdrop={<Painting kind="scene" />}>
      <View style={styles.top}>
        <CircleButton
          icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
          label={phoneWords.back}
          onPress={onBack}
          variant="floating"
        />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
      >
        <View style={styles.hero}>
          <ProjectTile glyph={look.glyph} hue={look.hue} size={tile} />
          <TextInput
            accessibilityLabel={words.name}
            autoCorrect={false}
            maxLength={STUDIO_PROJECT_NAME_MAX_CHARS}
            onChangeText={setName}
            placeholder={words.nameIt}
            placeholderTextColor={colors.textSubtle}
            returnKeyType="done"
            style={styles.name}
            value={name}
          />
        </View>
        {typing ? null : (
          <View style={styles.card}>
            <SegmentedToggle
              onChange={setTab}
              options={TABS.map((value) => ({ value, label: words.tabs[value] }))}
              value={tab}
            />
            <ScrollView
              contentContainerStyle={tab === "repository" ? undefined : styles.grid}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              style={styles.choices}
            >
              {tab === "glyph" ? (
                glyphs.map((id) => (
                  <Choice key={id} label={words.glyphName(id)} onPress={() => setGlyph(id)} selected={look.glyph === id}>
                    <SkillGlyphDrawing ink={colors.textPrimary} shapes={projectGlyphShapes(id)} size={24} />
                  </Choice>
                ))
              ) : tab === "colour" ? (
                PROJECT_LOOK_HUES.map((degree, index) => (
                  <Choice
                    key={degree}
                    label={words.colours[index]!}
                    onPress={() => setHue(degree)}
                    selected={look.hue === degree}
                  >
                    <ProjectTile glyph={look.glyph} hue={degree} size={36} />
                  </Choice>
                ))
              ) : (
                <View style={styles.repository}>
                  <Text style={styles.hint}>
                    {editing?.chatId ? words.chatStaysInItsFolder : words.repositoryHint}
                  </Text>
                  {place && !editing && projectPlaces.length > 1 ? (
                    <SheetOption
                      icon={<PlaceGlyph place={place} />}
                      label={place.machineName}
                      onPress={() => setChoosingPlace(true)}
                      opens
                      sub={words.machineOfProject}
                    />
                  ) : null}
                  {!listing && deviceId ? (
                    <SkeletonRows count={2} label={phoneWords.readingFolders} />
                  ) : (
                    folders.map((folder) => (
                      <SheetOption
                        icon={<FolderGlyph size={iconSize.sm} />}
                        key={folder.path}
                        label={folder.name}
                        onPress={() =>
                          deviceId && setPicked({ deviceId, folders: foldersAfterTap(repositories, folder.path, several) })
                        }
                        selected={repositories.includes(folder.path)}
                        sub={folder.path}
                      />
                    ))
                  )}
                  {place?.folders ? (
                    <SheetOption
                      icon={<PlusIcon size={iconSize.sm} tone="textMuted" />}
                      label={phoneWords.anotherFolder}
                      onPress={() => onChooseFolder(place)}
                      opens
                    />
                  ) : null}
                  {repositories.length > 0 ? (
                    <SheetOption
                      label={phoneWords.severalRepositories}
                      onPress={() => {
                        // Back to one: the first, which is where the project's chat works.
                        if (several && deviceId) setPicked({ deviceId, folders: repositories.slice(0, 1) });
                        setSeveral(!several);
                      }}
                      switchedOn={several}
                    />
                  ) : null}
                </View>
              )}
            </ScrollView>
          </View>
        )}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: Math.max(inset, space.lg) }]}>
        <View style={styles.footButton}>
          <PrimaryButton label={words.surpriseMe} onPress={surprise} variant="secondary" />
        </View>
        <View style={styles.footButton}>
          <PrimaryButton
            busy={saving}
            // A name is the one thing that a project cannot do without.
            disabled={!name.trim()}
            label={editing ? (saving ? phoneWords.saving : words.save) : saving ? phoneWords.creating : words.create}
            onPress={() => void save()}
          />
        </View>
      </View>
      <BottomSheet onClose={() => setChoosingPlace(false)} title={words.machineOfProject} visible={choosingPlace}>
        {projectPlaces.map((entry) => (
          <SheetOption
            icon={<PlaceGlyph place={entry} />}
            key={entry.deviceId}
            label={entry.machineName}
            onPress={() => {
              setPlaceId(entry.deviceId);
              setChoosingPlace(false);
            }}
            selected={entry.deviceId === deviceId}
          />
        ))}
      </BottomSheet>
      <LeaveQuestion dirty={dirty} />
    </ScreenFrame>
  );
}

function PlaceGlyph({ place }: { place: Pick<ProjectPlace, "machineMark"> }) {
  return place.machineMark ? (
    <MachineGlyph colour={place.machineMark.colour} kind={place.machineMark.kind} size={iconSize.sm} />
  ) : (
    <RemoteMachineGlyph size={iconSize.sm} />
  );
}

function Choice({
  label,
  selected,
  onPress,
  children,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={styles.choice}
    >
      <View style={[styles.choiceFace, selected ? styles.choiceOn : null]}>{children}</View>
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    top: { flexDirection: "row", paddingHorizontal: space.lg, paddingTop: space.xs },
    scroll: { flex: 1 },
    content: { flexGrow: 1, justifyContent: "flex-end", gap: space.lg, paddingHorizontal: space.xl, paddingBottom: space.lg },
    hero: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.lg },
    name: {
      ...typography.title,
      ...floatingControl(theme),
      alignSelf: "stretch",
      minHeight: 48,
      paddingHorizontal: space.xl,
      paddingVertical: space.sm,
      borderRadius: radius.shell,
      textAlign: "center",
      color: colors.textPrimary,
    },
    card: { ...raisedCard(theme), borderRadius: radius.shell, padding: space.sm, gap: space.sm },
    choices: { height: CHOICES_HEIGHT },
    grid: { flexDirection: "row", flexWrap: "wrap" },
    choice: { width: "25%", height: 66, padding: space["2xs"] },
    choiceFace: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.overlay,
      borderWidth: 2,
      borderColor: "transparent",
      backgroundColor: colors.bgWell,
    },
    choiceOn: { borderColor: colors.accentPrimary },
    repository: { gap: space["2xs"] },
    hint: { ...typography.meta, color: colors.textMuted, paddingHorizontal: space.md, paddingVertical: space.xs },
    foot: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.xl, paddingTop: space.xs },
    footButton: { flex: 1 },
  });
};
