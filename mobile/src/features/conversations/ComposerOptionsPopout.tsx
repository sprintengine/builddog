import { useState } from "react";
import { View } from "react-native";
import { Circle, Path, Rect } from "react-native-svg";

import { FileTypeGlyph, iconSize, MachineGlyph, ScheduleIcon } from "../../components/glyphs";
import { GlyphFrame } from "../../components/glyphs/Glyph";
import { Popout, PopoutBack, PopoutDivider } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import { useTheme } from "../../theme/ThemeProvider";
import { SchedulePageView } from "../scheduled/SchedulePageView";
import { schedulePageTitle, type PhoneScheduleMenu } from "../scheduled/schedulePage";
import {
  ChatActionsPageView,
  chatActionsPageTitle,
  ThisChatGroup,
  type ChatActionsPage,
  type PhoneThisChat,
} from "./ChatActionsSheet";
import { START_AS_LABELS, type AttachSource, type ComposerOption, type StartAs } from "./composerOptions";
import { KnowledgeBaseOption, KnowledgeBasePageView, type PhoneKnowledgeBase } from "./KnowledgeBaseSheet";
import { knowledgePageTitle, type KnowledgeBasePage } from "./knowledgeBaseLogic";

const WIDTH = 264;

/** A picture: a frame with a hill and the sun. */
function PhotoGlyph({ color, size = iconSize.sm }: { color: string; size?: number }) {
  return (
    <GlyphFrame color={color} size={size} viewBox="0 0 16 16">
      <Rect fill="none" height="10.4" rx="1.4" stroke="currentColor" strokeWidth={1.4} width="12" x="2" y="2.8" />
      <Path
        d="m2.6 11.4 3.2-3.2 2.4 2.4 1.6-1.6 3.6 3.6"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.4}
      />
      <Circle cx="10.6" cy="6" fill="none" r="1.1" stroke="currentColor" strokeWidth={1.2} />
    </GlyphFrame>
  );
}

/** A camera: a body, its hump and the lens. */
function CameraGlyph({ color, size = iconSize.sm }: { color: string; size?: number }) {
  return (
    <GlyphFrame color={color} size={size} viewBox="0 0 16 16">
      <Path
        d="M2 5.6c0-.8.6-1.4 1.4-1.4h1.8l1.1-1.6h3.4l1.1 1.6h1.8c.8 0 1.4.6 1.4 1.4v6.6c0 .8-.6 1.4-1.4 1.4H3.4c-.8 0-1.4-.6-1.4-1.4Z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth={1.4}
      />
      <Circle cx="8" cy="8.8" fill="none" r="2.4" stroke="currentColor" strokeWidth={1.4} />
    </GlyphFrame>
  );
}

/** A page past the first, and the pages under it, which Back goes through. */
type OptionsPage =
  | { of: "schedule" }
  | { of: "knowledge"; page: KnowledgeBasePage }
  | { of: "chat"; page: ChatActionsPage };

/**
 * What the composer's "+" opens: what a message can carry, and under a line
 * the settings that `composerOptions` lists and the knowledge base. An open
 * chat's own actions come last. Schedule, Knowledge base and some of the
 * actions have pages, which open in the same pop-out.
 */
export function ComposerOptionsPopout({
  anchor,
  label,
  rows,
  onClose,
  onAttach,
  onSchedule,
  onStartAs,
  onContainer,
  schedule,
  thisChat,
  knowledge,
}: {
  anchor: Parameters<typeof Popout>[0]["anchor"];
  label: string;
  rows: readonly ComposerOption[];
  onClose: () => void;
  onAttach: (source: AttachSource) => void;
  /** The schedule's own sheet: the Schedule row without a page, or the page's Custom…. */
  onSchedule?: () => void;
  onStartAs?: (kind: StartAs) => void;
  /** New's Container row: a fresh container on the desktop, turned on or off. */
  onContainer?: () => void;
  /** The Schedule row's page of quick times, as the desktop's "+" menu has it. */
  schedule?: PhoneScheduleMenu | null;
  /** An open chat's This chat group, and the pages it leads to; absent on New. */
  thisChat?: PhoneThisChat | null;
  /** The project's knowledge base on the desktop: a row that leads to its kinds and choices. */
  knowledge?: PhoneKnowledgeBase | null;
}) {
  const { colors } = useTheme();
  const [pages, setPages] = useState<OptionsPage[]>([]);
  const open = (page: OptionsPage) => setPages((current) => [...current, page]);
  const back = () => setPages((current) => current.slice(0, -1));
  const place = { anchor, width: WIDTH, label, onClose, depth: pages.length };
  const page = pages.at(-1);
  if (page?.of === "schedule" && schedule)
    return (
      <Popout {...place} head={<PopoutBack label={schedulePageTitle(schedule.target)} onPress={back} />} onBack={back} page="schedule">
        <SchedulePageView model={schedule} onCustom={() => onSchedule?.()} onDone={onClose} />
      </Popout>
    );
  if (page?.of === "knowledge" && knowledge)
    return (
      <Popout
        {...place}
        head={<PopoutBack label={knowledgePageTitle(page.page)} onPress={back} />}
        onBack={back}
        page={`knowledge:${page.page}`}
      >
        <KnowledgeBasePageView
          model={knowledge}
          onDone={onClose}
          onPage={(next) => open({ of: "knowledge", page: next })}
          page={page.page}
        />
      </Popout>
    );
  const toChatPage = (next: ChatActionsPage) => open({ of: "chat", page: next });
  if (page?.of === "chat" && thisChat)
    return (
      <Popout
        {...place}
        head={<PopoutBack label={chatActionsPageTitle(page.page)} onPress={back} />}
        onBack={back}
        page={`chat:${page.page}`}
      >
        <ChatActionsPageView model={thisChat} onDone={onClose} onPage={toChatPage} page={page.page} />
      </Popout>
    );
  const attach = rows.filter((row) => row.kind === "attach");
  const settings = rows.filter((row) => row.kind !== "attach");
  const settled = settings.length > 0 || !!knowledge;
  return (
    <Popout {...place}>
      {attach.map((row) => (
        <SheetOption
          disabled={row.disabledReason !== null}
          icon={
            row.source === "camera" ? (
              <CameraGlyph color={colors.textMuted} />
            ) : row.source === "file" ? (
              <FileTypeGlyph kind="generic" size={iconSize.sm} />
            ) : (
              <PhotoGlyph color={colors.textMuted} />
            )
          }
          key={row.source}
          label={row.label}
          onPress={() => onAttach(row.source)}
          sub={row.disabledReason ?? undefined}
        />
      ))}
      {attach.length > 0 && settled ? <PopoutDivider /> : null}
      {settings.map((row) =>
        row.kind === "start-as" ? (
          <View accessibilityLabel={row.label} accessibilityRole="radiogroup" key="start-as">
            {row.choices.map((choice) => (
              <SheetOption
                key={choice}
                label={START_AS_LABELS[choice]}
                onPress={() => onStartAs?.(choice)}
                selected={choice === row.selected}
              />
            ))}
          </View>
        ) : row.kind === "container" ? (
          <SheetOption
            disabled={row.disabledReason !== null}
            icon={<MachineGlyph colour="neutral" ink={colors.textMuted} kind="container" size={iconSize.sm} />}
            key="container"
            label={row.label}
            onPress={() => onContainer?.()}
            sub={row.disabledReason ?? undefined}
            switchedOn={row.on}
          />
        ) : (
          <SheetOption
            disabled={row.disabledReason !== null}
            icon={<ScheduleIcon size={iconSize.sm} tone="textMuted" />}
            key="schedule"
            label={row.label}
            onPress={() => (schedule ? open({ of: "schedule" }) : onSchedule?.())}
            opens
            selected={row.on}
            sub={row.disabledReason ?? undefined}
          />
        ),
      )}
      {knowledge ? (
        <KnowledgeBaseOption
          model={knowledge}
          onOpen={() => {
            knowledge.load();
            open({ of: "knowledge", page: "kinds" });
          }}
        />
      ) : null}
      {thisChat && (attach.length > 0 || settled) ? <PopoutDivider /> : null}
      {thisChat ? <ThisChatGroup model={thisChat} onDone={onClose} onPage={toChatPage} /> : null}
    </Popout>
  );
}
