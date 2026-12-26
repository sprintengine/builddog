import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import type { SharedPlaces } from "../../../../packages/studio-protocol/src/public";
import type { MobileSession } from "../../api/types";
import { Card, CardRow, StatusDot } from "../../components/Card";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { StateBlock } from "../../components/StateBlock";
import { iconSize, RemoteMachineGlyph } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space } from "../../theme/tokens";
import { desktopStatus, desktopStatusDotTone, orderSessionsForFleet } from "../fleet/fleetLogic";
import { copy } from "../../../../src/shared/copy";
import { addedByWords, placeSentence, withAddedBy } from "../../../../src/shared/place-states";
import { phonePlaceViews } from "./phonePlaces";

/**
 * The paired desktops, one tap under Settings.
 *
 * A dot, a name, and how it was reached. Everything that used to sit on the
 * Settings root per desktop — endpoint, device id, protocol, last seen, and the
 * three revoke controls — is one more tap in, on the desktop it belongs to.
 *
 * Under them, the places that the desktops share and that this phone cannot
 * open itself: a machine that it is being introduced to, one that it is not
 * paired with any way to, an SSH machine, a container and a WSL distribution.
 * Each says in a sentence how it stands. Pressing one asks whether to forget
 * it on every device. A desktop that another one added says so after its state.
 */
export function DesktopsScreen({
  sessions,
  activeDeviceId,
  isFleetRefreshing,
  onRefreshFleet,
  onBack,
  onOpenDesktop,
  onStartPairing,
  sharedPlaces,
  onForgetPlace,
}: {
  /** Forget a place on every device of the owner. */
  onForgetPlace?: (placeId: string) => void;
  sessions: MobileSession[];
  /** The places that the paired desktops share, merged. */
  sharedPlaces: SharedPlaces | null;
  activeDeviceId: string | null;
  isFleetRefreshing: boolean;
  onRefreshFleet: () => void;
  onBack: () => void;
  onOpenDesktop: (deviceId: string) => void;
  onStartPairing: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const refreshControl = useRefreshControl(onRefreshFleet, isFleetRefreshing);
  const ordered = orderSessionsForFleet(sessions);
  const places = phonePlaceViews(sharedPlaces, sessions);
  const learned = places.filter((view) => view.here.kind !== "known");
  const words = copy.phone.settings.desktopsScreen;
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  // Kept while the sheet leaves, so that its question does not blank on the way out.
  const asked = useRef(asking);
  if (asking) asked.current = asking;
  const addedBy = (session: MobileSession) =>
    addedByWords(places.find((view) => view.place.id === session.environmentId));

  return (
    <ScreenFrame backLabel={copy.phone.settings.desktopsScreen.backToSettings} count={sessions.length} onBack={onBack} title={copy.phone.settings.desktopsScreen.pairedDesktops}>
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        {ordered.length === 0 ? (
          <StateBlock
            icon={<RemoteMachineGlyph size={iconSize.md} />}
            title={words.noDesktopsArePairedWith}
            action={{ label: words.pairADesktop, onPress: onStartPairing }}
          />
        ) : (
          <Card variant="list">
            {ordered.map((item, index) => {
              const status = desktopStatus(item);
              const meta = withAddedBy(status.words, addedBy(item));
              return (
                <CardRow
                  accessibilityLabel={`${item.desktopName}, ${meta}`}
                  chevron
                  first={index === 0}
                  key={item.deviceId}
                  leading={<StatusDot tone={desktopStatusDotTone(status)} />}
                  meta={meta}
                  onPress={() => onOpenDesktop(item.deviceId)}
                  selected={item.deviceId === activeDeviceId}
                  title={item.desktopName}
                />
              );
            })}
          </Card>
        )}
        {learned.length > 0 ? (
          <Card variant="list">
            {learned.map((view, index) => {
              const sentence = placeSentence(view);
              return (
                <CardRow
                  accessibilityLabel={`${view.place.name}, ${sentence}`}
                  first={index === 0}
                  key={view.place.id}
                  leading={<StatusDot tone="neutral" />}
                  meta={sentence}
                  {...(onForgetPlace ? { onPress: () => setAsking({ id: view.place.id, name: view.place.name }) } : {})}
                  title={view.place.name}
                />
              );
            })}
          </Card>
        ) : null}
        {ordered.length ? (
          <View style={styles.action}>
            <PrimaryButton label={words.pairAnotherDesktop} onPress={onStartPairing} variant="secondary" />
          </View>
        ) : null}
      </ScrollView>
      <ConfirmSheet
        body={words.itLeavesEveryDevice}
        confirm={words.forget}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) onForgetPlace?.(asking.id);
          setAsking(null);
        }}
        title={words.forgetPlace(asked.current?.name ?? "")}
        visible={asking !== null}
      />
    </ScreenFrame>
  );
}

const createStyles = () =>
  StyleSheet.create({
    action: {
      paddingTop: space.sm,
    },
  });
