import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import type { Resident } from "../../../../packages/studio-protocol/src/public";
import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { AgentsGlyph, CloseIcon, iconSize, MoreIcon, PencilIcon, PlusIcon } from "../../components/glyphs";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { CantReach, StateBlock } from "../../components/StateBlock";
import { SheetOption } from "../../components/SheetOption";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useToast } from "../../components/Toast";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { useChats } from "../conversations/ChatsContext";
import { chatListUpdateLine } from "../conversations/conversationListLogic";
import {
  listedResidents,
  newResidentPlace,
  noNewResidentLine,
  residentClip,
  residentLine,
  residentSpoken,
} from "./residentLines";
import { ResidentFigure } from "./ResidentFigure";
import { useDesktopsAgents } from "./useDesktopsAgents";

const words = copy.phone.residents.list;
const FACE = 60;

type Picked = { session: MobileSession; resident: Resident };

/**
 * The person's agents on every paired desktop, each a face, a name and one
 * line, in one list. A new one is made on the home machine, or on the desktop
 * that the phone is looking at while none is chosen. One that lives on another
 * computer names it.
 */
export function ResidentsScreen({
  session,
  sessions,
  onBack,
  onOpen,
  onMake,
}: {
  /** The desktop that the phone is looking at. */
  session: MobileSession | null;
  sessions: MobileSession[];
  onBack: () => void;
  onOpen: (target: { deviceId: string; residentId: string }) => void;
  /** The maker: for a new one on a desktop, or to edit the one that is named. */
  onMake: (target: { deviceId: string; residentId?: string }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const content = useListContentStyle(space["2xl"]);
  const toast = useToast();
  const desktops = useDesktopsAgents(sessions);
  const place = newResidentPlace(desktops, session?.deviceId ?? null);
  const listed = listedResidents(desktops, place);
  const { stale } = useChats();
  const why = place ? noNewResidentLine(place, stale) : null;
  const [picked, setPicked] = useState<Picked | null>(null);
  // Kept while its question slides away, so the question does not lose its name.
  const [deleting, setDeleting] = useState<Picked | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const handoff = useSheetHandoff();

  // Every desktop still being asked, or out of reach: neither is a list with nobody in it.
  const reaches = desktops.map(({ agents }) => agents.reach);
  const reading = listed.length === 0 && !why && reaches.includes("asking");
  const away =
    listed.length === 0 && !why && !reading && reaches.length > 0 && reaches.every((reach) => reach === "away")
      ? desktops.map(({ session: desktop }) => ({ name: desktop.desktopName, update: chatListUpdateLine(stale, desktop.deviceId) }))
      : null;
  const unreachable = away?.filter(({ update }) => !update).map(({ name }) => name) ?? [];

  const ready = place?.state === "ready" ? place.session : null;
  const make = () => {
    if (ready) onMake({ deviceId: ready.deviceId });
  };
  const remove = async ({ session, resident }: Picked) => {
    if (removing) return;
    setRemoving(true);
    setProblem(null);
    const result = await createResidentsApi(session).delete(resident.id);
    setRemoving(false);
    if (!result.ok) return setProblem(result.message ?? copy.phone.api.desktopStudio.theDesktopDidNotAnswer);
    setAsking(false);
    toast.show(words.deleted(resident.name), "success");
  };

  return (
    <ScreenFrame
      backLabel={words.back}
      ground="quiet"
      onBack={onBack}
      title={words.dogBots}
      trailing={
        ready ? (
          <CircleButton icon={<PlusIcon size={iconSize.md} tone="textPrimary" />} label={words.newDogBot} onPress={make} />
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={content}>
        {listed.map(({ session: desktop, resident, computer }) => (
          <Row
            computer={computer}
            face={<ResidentFigure clip={residentClip(resident.state)} look={resident.look} size={FACE} />}
            hint={words.rowHint}
            key={`${desktop.deviceId}:${resident.id}`}
            line={residentLine(resident)}
            name={resident.name}
            more={words.more(resident.name)}
            onMore={() => setPicked({ session: desktop, resident })}
            onPress={() => onOpen({ deviceId: desktop.deviceId, residentId: resident.id })}
            spoken={residentSpoken(resident, computer)}
            strong={resident.state === "needs-you" || resident.unread}
          />
        ))}
        {reading ? (
          <SkeletonRows label={words.reading} />
        ) : away ? (
          <>
            {away.map(({ update }) =>
              update ? (
                <Text key={update} style={styles.why}>
                  {update}
                </Text>
              ) : null,
            )}
            {unreachable.length > 0 ? <CantReach names={unreachable} /> : null}
          </>
        ) : listed.length === 0 && (ready || why) ? (
          <StateBlock
            action={ready ? { label: words.newDogBot, onPress: make } : null}
            body={why ?? words.none}
            icon={<AgentsGlyph size={iconSize.md} tone="textMuted" />}
            title={words.noneTitle}
          />
        ) : why ? (
          <Text style={styles.why}>{why}</Text>
        ) : null}
      </ScrollView>

      <BottomSheet
        onClose={() => setPicked(null)}
        onDismiss={handoff.onDismiss}
        title={picked?.resident.name ?? words.dogBots}
        visible={picked !== null}
      >
        <SheetOption
          icon={<PencilIcon size={iconSize.sm} />}
          label={words.edit}
          onPress={() => {
            const target = picked;
            setPicked(null);
            if (target)
              handoff.after(() => onMake({ deviceId: target.session.deviceId, residentId: target.resident.id }));
          }}
        />
        <SheetOption
          danger
          icon={<CloseIcon size={iconSize.sm} />}
          label={words.delete}
          onPress={() => {
            const target = picked;
            setPicked(null);
            setDeleting(target);
            setProblem(null);
            handoff.after(() => setAsking(true));
          }}
        />
      </BottomSheet>
      <ConfirmSheet
        body={words.deleteWhat}
        busy={removing}
        busyLabel={words.deleting}
        confirm={words.delete}
        error={problem}
        onCancel={() => setAsking(false)}
        onConfirm={() => deleting && void remove(deleting)}
        title={words.deleteTitle(deleting?.resident.name ?? "")}
        visible={asking}
      />
    </ScreenFrame>
  );
}

function Row({
  face,
  name,
  computer,
  line,
  spoken,
  hint,
  strong = false,
  onPress,
  more,
  onMore,
}: {
  face: ReactNode;
  name: string;
  /** The computer that it lives on, where the row names it. */
  computer: string | null;
  line: string;
  spoken: string;
  hint: string;
  /** Its line asks for the person, or is new to them. */
  strong?: boolean;
  onPress: () => void;
  /** Names the button that opens Edit and Delete, which a long press opens too. */
  more: string;
  onMore: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      // The row speaks as one element, so its button is offered as its action.
      accessibilityActions={[{ name: "more", label: more }]}
      accessibilityHint={hint}
      accessibilityLabel={spoken}
      accessibilityRole="button"
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "more") onMore();
      }}
      onLongPress={onMore}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      {face}
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.name}>
          {name}
          {computer ? <Text style={styles.computer}>{`  ${computer}`}</Text> : null}
        </Text>
        <Text numberOfLines={1} style={[styles.line, strong ? styles.lineStrong : null]}>
          {line}
        </Text>
      </View>
      <CircleButton icon={<MoreIcon size={iconSize.md} />} label={more} onPress={onMore} variant="quiet" />
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xl,
      minHeight: 84,
      paddingVertical: space.lg,
      paddingHorizontal: space.md,
      borderRadius: radius.shell,
    },
    rowPressed: { backgroundColor: colors.bgHover },
    rowText: { flex: 1, minWidth: 0, gap: space["3xs"] },
    name: { ...typography.heading, fontSize: 18, lineHeight: 24, color: colors.textPrimary },
    computer: { ...typography.meta, color: colors.textMuted },
    line: { ...typography.body, color: colors.textMuted },
    lineStrong: { color: colors.textPrimary, fontWeight: fontWeight.emphasis },
    why: { ...typography.body, color: colors.textMuted, padding: space.md },
  });
};
