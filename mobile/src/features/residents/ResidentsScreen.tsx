import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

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
import { copy } from "../../../../src/shared/copy";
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
  const why = place ? noNewResidentLine(place) : null;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [deleting, setDeleting] = useState<Picked | null>(null);
  const handoff = useSheetHandoff();

  const ready = place?.state === "ready" ? place.session : null;
  const make = () => {
    if (ready) onMake({ deviceId: ready.deviceId });
  };
  const remove = async ({ session, resident }: Picked) => {
    setDeleting(null);
    const result = await createResidentsApi(session).delete(resident.id);
    if (result.ok) toast.show(words.deleted(resident.name), "success");
    else toast.show(result.message ?? copy.phone.api.desktopStudio.theDesktopDidNotAnswer, "error");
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
            onLongPress={() => setPicked({ session: desktop, resident })}
            onPress={() => onOpen({ deviceId: desktop.deviceId, residentId: resident.id })}
            spoken={residentSpoken(resident, computer)}
            strong={resident.state === "needs-you" || resident.unread}
          />
        ))}
        {listed.length === 0 && (ready || why) ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>{why ?? words.none}</Text>
            {ready ? <PrimaryButton label={words.newDogBot} onPress={make} /> : null}
          </View>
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
  computer,
  line,
  spoken,
  hint,
  strong = false,
  onPress,
  onLongPress,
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
  onLongPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={spoken}
      accessibilityRole="button"
      onLongPress={onLongPress}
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
    empty: { ...raisedCard(theme), gap: space.xl, padding: space["2xl"] },
    emptyText: { ...typography.body, color: colors.textDefault },
    why: { ...typography.body, color: colors.textMuted, padding: space.md },
    warning: { ...typography.body, color: colors.textDefault, paddingBottom: space.sm },
  });
};
