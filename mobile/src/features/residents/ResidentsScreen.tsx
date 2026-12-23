import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { openDogChat } from "../../api/dogChat";
import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import type { Resident } from "../../../../packages/studio-protocol/src/public";
import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { iconSize, PlusIcon } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useToast } from "../../components/Toast";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import type { ConversationTarget } from "../conversations/conversationLogic";
import { DogFigure } from "../dog/DogFigure";
import { copy } from "../../../../src/shared/copy";
import { agentsAreOn, agentsGroups, residentClip, residentLine, residentSpoken } from "./residentLines";
import { ResidentFigure } from "./ResidentFigure";
import { useDesktopsAgents } from "./useDesktopsAgents";

const words = copy.phone.residents.list;
const FACE = 60;
const nothing = () => undefined;

type Picked = { session: MobileSession; resident: Resident };

/**
 * The person's agents on every paired desktop, each a face, a name and one
 * line. Dog is first while he is on. The desktops are named only when more
 * than one of them has agents.
 */
export function ResidentsScreen({
  sessions,
  onBack,
  onOpen,
  onOpenDog,
  onMake,
}: {
  sessions: MobileSession[];
  onBack: () => void;
  onOpen: (target: { deviceId: string; residentId: string }) => void;
  onOpenDog: (target: ConversationTarget) => void;
  /** The maker: for a new one on a desktop, or to edit the one that is named. */
  onMake: (target: { deviceId: string; residentId?: string }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const content = useListContentStyle(space["2xl"]);
  const toast = useToast();
  const desktops = useDesktopsAgents(sessions);
  const groups = agentsGroups(desktops);
  const makeable = groups.filter((group) => group.on);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [deleting, setDeleting] = useState<Picked | null>(null);
  const [openingDog, setOpeningDog] = useState(false);
  const handoff = useSheetHandoff();

  const openDog = async (session: MobileSession) => {
    if (openingDog) return;
    setOpeningDog(true);
    const result = await openDogChat(session);
    setOpeningDog(false);
    if (result.ok && result.data) onOpenDog({ deviceId: session.deviceId, thread: result.data });
    else toast.show({ title: copy.phone.dog.dogButton.dogsChatDidNotOpen, message: result.message, tone: "error" });
  };
  const make = () => {
    if (makeable.length > 1) setChoosing(true);
    else if (makeable[0]) onMake({ deviceId: makeable[0].session.deviceId });
  };
  const remove = async ({ session, resident }: Picked) => {
    setDeleting(null);
    const result = await createResidentsApi(session).delete(resident.id);
    if (result.ok) toast.show(words.deleted(resident.name), "success");
    else toast.show(result.message ?? copy.phone.api.desktopStudio.theDesktopDidNotAnswer, "error");
  };

  const empty = groups.every((group) => group.residents.length === 0);
  return (
    <ScreenFrame
      backLabel={words.back}
      ground="quiet"
      onBack={onBack}
      title={words.agents}
      trailing={
        makeable.length ? (
          <CircleButton icon={<PlusIcon size={iconSize.md} tone="textPrimary" />} label={words.newAgent} onPress={make} />
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={content}>
        {groups.map((group) => (
          <View key={group.session.deviceId}>
            {groups.length > 1 ? (
              <Text accessibilityRole="header" numberOfLines={1} style={styles.desktop}>
                {group.session.desktopName}
              </Text>
            ) : null}
            {group.dog ? (
              <Row
                face={<DogFigure clip="waiting-for-input" size={FACE} onClipEnd={nothing} />}
                line={words.dogLine}
                name={words.dog}
                onPress={() => void openDog(group.session)}
              />
            ) : null}
            {group.residents.map((resident) => (
              <Row
                face={<ResidentFigure clip={residentClip(resident.state)} look={resident.look} size={FACE} />}
                hint={words.rowHint}
                key={resident.id}
                line={residentLine(resident)}
                name={resident.name}
                onLongPress={() => setPicked({ session: group.session, resident })}
                onPress={() => onOpen({ deviceId: group.session.deviceId, residentId: resident.id })}
                spoken={residentSpoken(resident)}
                strong={resident.state === "needs-you" || resident.unread}
              />
            ))}
          </View>
        ))}
        {empty ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>{agentsAreOn(desktops) ? words.none : words.turnedOff}</Text>
            {makeable.length ? <PrimaryButton label={words.newAgent} onPress={make} /> : null}
          </View>
        ) : null}
      </ScrollView>

      <BottomSheet
        onClose={() => setChoosing(false)}
        onDismiss={handoff.onDismiss}
        title={words.newAgentWhere}
        visible={choosing}
      >
        {makeable.map((group) => (
          <SheetOption
            key={group.session.deviceId}
            label={group.session.desktopName}
            onPress={() => {
              setChoosing(false);
              handoff.after(() => onMake({ deviceId: group.session.deviceId }));
            }}
          />
        ))}
      </BottomSheet>
      <BottomSheet
        onClose={() => setPicked(null)}
        onDismiss={handoff.onDismiss}
        title={picked?.resident.name ?? words.agents}
        visible={picked !== null}
      >
        <SheetOption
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
          label={words.delete}
          onPress={() => {
            const target = picked;
            setPicked(null);
            handoff.after(() => setDeleting(target));
          }}
        />
      </BottomSheet>
      <BottomSheet
        onClose={() => setDeleting(null)}
        title={words.deleteTitle(deleting?.resident.name ?? "")}
        visible={deleting !== null}
      >
        <Text style={styles.warning}>{words.deleteWhat}</Text>
        <PrimaryButton label={words.delete} onPress={() => deleting && void remove(deleting)} variant="danger" />
        <PrimaryButton label={words.cancel} onPress={() => setDeleting(null)} variant="ghost" />
      </BottomSheet>
    </ScreenFrame>
  );
}

function Row({
  face,
  name,
  line,
  spoken,
  hint,
  strong = false,
  onPress,
  onLongPress,
}: {
  face: ReactNode;
  name: string;
  line: string;
  spoken?: string;
  hint?: string;
  /** Its line asks for the person, or is new to them. */
  strong?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={spoken ?? `${name}, ${line}`}
      accessibilityRole="button"
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      {face}
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        <Text numberOfLines={1} style={[styles.line, strong ? styles.lineStrong : null]}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    desktop: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textMuted, paddingBottom: space.xs },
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
    line: { ...typography.body, color: colors.textMuted },
    lineStrong: { color: colors.textPrimary, fontWeight: fontWeight.emphasis },
    empty: { ...raisedCard(theme), gap: space.xl, padding: space["2xl"] },
    emptyText: { ...typography.body, color: colors.textDefault },
    warning: { ...typography.body, color: colors.textDefault, paddingBottom: space.sm },
  });
};
