import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from "react-native";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { Path } from "react-native-svg";

import type { DesktopTarget } from "../../api/desktopStudio";
import type { ApiResult } from "../../api/types";
import type { ComputerDestination, ComputerView, Resident } from "../../../../packages/studio-protocol/src/public";
import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { ChevronIcon, iconSize } from "../../components/glyphs";
import { GlyphFrame } from "../../components/glyphs/Glyph";
import { useKeyboardCover } from "../../components/KeyboardRoom";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { useToast } from "../../components/Toast";
import { readClipboard } from "../../components/clipboard";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { floatingControl, fontWeight, radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { ComputerPicture } from "./ComputerPicture";
import { createControlKeeper } from "./control";
import { createInputSender } from "./inputSender";
import { ResidentFigure } from "./ResidentFigure";
import { ResidentPainting } from "./ResidentPainting";
import { browserLine, residentClip, siteOf } from "./residentLines";
import {
  held,
  heldZoom,
  HOLD_MS,
  lifted,
  NO_ZOOM,
  NOT_TOUCHING,
  touched,
  type Point,
  type Size,
  type Touching,
  type TouchStep,
} from "./touch";
import { keyPress, typed } from "./typing";
import { useComputer } from "./useComputer";

const words = copy.phone.residents.browser;

/**
 * An agent's page, full screen: watched, and used once the person takes
 * control (`touch.ts` says what each touch does). Leaving the screen hands the
 * page back. Going to another app, for a code or a password, ends control with
 * the connection, and it is taken again when the person comes back.
 */
export function ResidentBrowserScreen({
  target,
  resident,
  take,
  onBack,
}: {
  target: DesktopTarget;
  resident: Resident;
  /** Take control as it opens: the person pressed Take control in the chat. */
  take: boolean;
  onBack: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const inset = useScreenBottomInset();
  const focused = useIsFocused();
  const [room, setSpace] = useState<Size>({ width: 0, height: 0 });
  const { view, setView, frames, onDrawn, api, following } = useComputer(target, resident.id, {
    shown: focused,
    width: room.width,
  });
  const inControl = view?.control === "you" && following;
  const [asking, setAsking] = useState(false);
  const [pageMenu, setPageMenu] = useState(false);

  const control = useRef<ComputerView["control"]>("agent");
  control.current = view?.control ?? "agent";
  const answer = useCallback(
    (result: ApiResult<ComputerView>, refused: string) => {
      if (result.ok && result.data) {
        // Known here at once, for a person who leaves before it is drawn.
        control.current = result.data.control;
        setView(result.data);
      } else toast.show({ title: refused, message: result.message, tone: "error" });
    },
    [setView, toast],
  );
  const keeper = useMemo(() => (api ? createControlKeeper(api) : null), [api]);
  const takeControl = useCallback(async () => {
    if (!keeper) return;
    setAsking(true);
    answer(await keeper.take(), words.notTaken);
    setAsking(false);
  }, [keeper, answer]);
  const handBack = async () => {
    if (!api) return;
    Keyboard.dismiss();
    setAsking(true);
    answer(await api.handBack(), words.notHandedBack);
    setAsking(false);
  };

  // Control is wanted when the chat's button opened this, and again after the app was away with it.
  const wanted = useRef(take);
  useEffect(() => {
    if (!following) {
      if (control.current === "you") wanted.current = true;
      return;
    }
    if (!wanted.current) return;
    wanted.current = false;
    void takeControl();
  }, [following, takeControl]);
  // Leaving the screen hands the page back, so that the agent does not wait for somebody who has gone.
  useEffect(() => () => keeper?.leave(control.current), [keeper]);

  const sender = useMemo(
    () =>
      createInputSender(
        async (events) => (await api?.input(events))?.ok === true,
        () => toast.show(words.notSent, "error"),
      ),
    [api, toast],
  );
  useEffect(() => {
    if (!inControl) sender.drop();
  }, [inControl, sender]);

  const go = (to: ComputerDestination) => {
    setPageMenu(false);
    void api?.navigate(to).then((result) => answer(result, words.notSent));
  };

  // The phone's own Paste has no field to show itself in, so the page's menu has one. The text may be a password, so
  // it is only sent on.
  const paste = async () => {
    setPageMenu(false);
    const text = await readClipboard();
    if (text) sender.push(typed("", text));
    else toast.show(words.nothingToPaste, "error");
  };

  const frame = frames[frames.length - 1];
  const site = siteOf(view?.url ?? null);
  return (
    <ScreenFrame backdrop={<ResidentPainting id={resident.painting} />}>
      <View style={styles.top}>
        <CircleButton
          icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
          label={words.back}
          onPress={onBack}
          variant="floating"
        />
        {site || inControl ? (
          <Pressable
            accessibilityHint={inControl ? words.pageHint : undefined}
            accessibilityRole={inControl ? "button" : "text"}
            disabled={!inControl}
            onPress={() => setPageMenu(true)}
            style={styles.site}
          >
            <Text ellipsizeMode="head" numberOfLines={1} style={styles.siteText}>
              {site ?? words.page}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View style={[styles.stage, inControl ? styles.stageMine : null]}>
        {/* Measured inside the ring, since that is where the picture is. */}
        <View
          onLayout={({ nativeEvent: { layout } }) => setSpace({ width: layout.width, height: layout.height })}
          style={styles.room}
        >
        {view?.open && frame ? (
          <PageTouches control={inControl} frame={frame} onEvents={sender.push} space={room}>
            <ComputerPicture frames={frames} onDrawn={onDrawn} />
          </PageTouches>
        ) : (
          <Text style={styles.quiet}>{view && !view.open ? words.nothingOpen(resident.name) : words.connecting}</Text>
        )}
        </View>
      </View>
      <View style={[styles.foot, { marginBottom: Math.max(inset, space.lg) }]}>
        <View style={styles.saying}>
          <ResidentFigure
            clip={inControl ? "waiting-for-input" : residentClip(resident.state)}
            look={resident.look}
            size={36}
          />
          <Text accessibilityLiveRegion="polite" numberOfLines={4} style={styles.sayingText}>
            {view ? browserLine(resident.name, view) : words.connecting}
          </Text>
          {inControl ? <PageKeyboard onEvents={sender.push} /> : null}
        </View>
        {inControl ? (
          <PrimaryButton disabled={asking} label={words.handBack} onPress={() => void handBack()} />
        ) : view && view.control === "agent" && (view.open || view.help) ? (
          <PrimaryButton
            disabled={asking || !following}
            label={words.takeControl}
            onPress={() => void takeControl()}
            variant={view.help ? "primary" : "secondary"}
          />
        ) : null}
      </View>
      <BottomSheet onClose={() => setPageMenu(false)} title={site ?? words.page} visible={pageMenu && inControl}>
        <SheetOption label={words.paste} onPress={() => void paste()} />
        <SheetOption label={words.goBack} onPress={() => go({ go: "back" })} />
        <SheetOption label={words.reload} onPress={() => go({ go: "reload" })} />
      </BottomSheet>
    </ScreenFrame>
  );
}

/** The space that the page's picture is in, and what fingers do there. */
function PageTouches({
  frame,
  space: room,
  control,
  onEvents,
  children,
}: {
  frame: Size;
  space: Size;
  control: boolean;
  onEvents: (events: TouchStep["events"]) => void;
  children: ReactNode;
}) {
  const [zoom, setZoom] = useState(NO_ZOOM);
  const touching = useRef<Touching>(NOT_TOUCHING);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Where the space starts on the screen, read as a finger goes down. */
  const origin = useRef<Point>({ x: 0, y: 0 });
  // Held again as it is drawn: the keyboard or a page of another shape changes what fits.
  const shown = heldZoom(zoom, frame, room);
  const now = useRef({ frame, space: room, zoom: shown, control });
  now.current = { frame, space: room, zoom: shown, control };

  const endHold = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(() => endHold, []);
  // A touch that began before control changed hands finishes as nothing.
  useEffect(() => {
    endHold();
    if (touching.current.kind !== "none") touching.current = { kind: "spent" };
  }, [control]);
  const apply = (step: TouchStep) => {
    touching.current = step.touching;
    if (step.touching.kind !== "press") endHold();
    if (step.zoom !== now.current.zoom) {
      // Kept here too, for a second move that comes before the first is drawn.
      now.current = { ...now.current, zoom: step.zoom };
      setZoom(step.zoom);
    }
    if (step.events.length) onEvents(step.events);
  };
  const fingers = (event: GestureResponderEvent): Point[] =>
    event.nativeEvent.touches.map((touch) => ({
      x: touch.pageX - origin.current.x,
      y: touch.pageY - origin.current.y,
    }));
  const move = (event: GestureResponderEvent) => apply(touched(touching.current, fingers(event), now.current));

  return (
    <View
      accessibilityLabel={words.picture}
      accessibilityRole="image"
      accessible
      onMoveShouldSetResponder={() => true}
      onResponderEnd={(event) => {
        if (event.nativeEvent.touches.length > 0) move(event);
        else apply(lifted(touching.current, now.current));
      }}
      onResponderGrant={({ nativeEvent }) => {
        origin.current = { x: nativeEvent.pageX - nativeEvent.locationX, y: nativeEvent.pageY - nativeEvent.locationY };
      }}
      onResponderMove={move}
      onResponderStart={(event) => {
        move(event);
        if (touching.current.kind !== "press" || !now.current.control) return;
        endHold();
        hold.current = setTimeout(() => {
          const step = held(touching.current, now.current);
          if (step.events.length) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
          apply(step);
        }, HOLD_MS);
      }}
      onResponderTerminate={() => {
        endHold();
        touching.current = NOT_TOUCHING;
      }}
      onResponderTerminationRequest={() => false}
      onStartShouldSetResponder={() => true}
      style={pageStyles.space}
    >
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { transformOrigin: [0, 0, 0], transform: [{ translateX: shown.x }, { translateY: shown.y }, { scale: shown.scale }] },
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const pageStyles = StyleSheet.create({ space: { flex: 1, overflow: "hidden" } });

/**
 * The button that brings up the phone's keyboard, and the field that it types
 * into, which nobody sees: what is typed shows on the page. The field learns
 * nothing and suggests nothing, since it may be a password.
 */
function PageKeyboard({ onEvents }: { onEvents: (events: TouchStep["events"]) => void }) {
  const { colors } = useTheme();
  const field = useRef<TextInput>(null);
  const before = useRef("");
  const up = useKeyboardCover() > 0;
  return (
    <View>
      <TextInput
        accessibilityElementsHidden
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect={false}
        caretHidden
        contextMenuHidden
        importantForAccessibility="no-hide-descendants"
        importantForAutofill="no"
        onChangeText={(after) => {
          onEvents(typed(before.current, after));
          before.current = after;
        }}
        onKeyPress={({ nativeEvent }) => {
          // An empty field has no words to lose, but the page's field may.
          // not-copy: the name of a key that the page is sent.
          if (nativeEvent.key === "Backspace" && before.current === "") onEvents(keyPress("Backspace"));
        }}
        onSubmitEditing={() => {
          // not-copy: the name of a key that the page is sent.
          onEvents(keyPress("Enter"));
          before.current = "";
          field.current?.clear();
        }}
        ref={field}
        spellCheck={false}
        style={keyboardStyles.field}
        submitBehavior="submit"
        textContentType="none"
      />
      <CircleButton
        active={up}
        icon={
          <GlyphFrame color={colors.textPrimary} size={iconSize.lg} viewBox="0 0 24 24">
            <Path
              d="M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6ZM6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M6.5 12.5h.01M10 12.5h.01M14 12.5h.01M17.5 12.5h.01M8.5 15.3h7"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.6}
            />
          </GlyphFrame>
        }
        label={words.keyboard}
        onPress={() => {
          if (up) return Keyboard.dismiss();
          // Android's Back puts the keyboard away and leaves the field focused, and focusing it again would do nothing.
          field.current?.blur();
          field.current?.focus();
        }}
      />
    </View>
  );
}

const keyboardStyles = StyleSheet.create({ field: { position: "absolute", width: 1, height: 1, opacity: 0, padding: 0 } });

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    top: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.xs },
    site: {
      ...floatingControl(theme),
      flexShrink: 1,
      minHeight: 40,
      justifyContent: "center",
      paddingHorizontal: space.xl,
      borderRadius: radius.chip,
    },
    siteText: { ...typography.body, fontWeight: fontWeight.medium, color: colors.textPrimary },
    stage: {
      flex: 1,
      margin: space.sm,
      borderRadius: radius.overlay,
      borderWidth: 3,
      borderColor: "transparent",
      overflow: "hidden",
      backgroundColor: colors.bgActive,
    },
    room: { flex: 1, justifyContent: "center" },
    // The accent around the page says that the person has it.
    stageMine: { borderColor: colors.accentPrimary },
    quiet: { ...typography.body, color: colors.textMuted, textAlign: "center", padding: space["3xl"] },
    foot: { ...raisedCard(theme), borderRadius: radius.shell, gap: space.lg, marginHorizontal: space.lg, padding: space.lg },
    saying: { flexDirection: "row", alignItems: "center", gap: space.lg },
    sayingText: { ...typography.body, flex: 1, color: colors.textPrimary },
  });
};
