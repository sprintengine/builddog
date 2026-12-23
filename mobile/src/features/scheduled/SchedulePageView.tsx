import { View } from "react-native";

import { CloseIcon, iconSize, ScheduleIcon } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { laterTimeAtPress, schedulePageRows, type PhoneScheduleMenu } from "./schedulePage";

/**
 * The Schedule page of the composer's "+": the quick
 * times with when each lands, Custom… and, while something is scheduled,
 * Don't schedule. A quick time or Don't schedule applies and closes the "+";
 * Custom… hands over to the schedule's own sheet.
 */
export function SchedulePageView({
  model,
  onDone,
  onCustom,
}: {
  model: PhoneScheduleMenu;
  /** Close the "+". */
  onDone: () => void;
  /** Close the "+" and open the schedule's own. */
  onCustom: () => void;
}) {
  const rows = schedulePageRows(model, Date.now());
  return (
    <View>
      {rows.map((row) =>
        row.kind === "later" ? (
          <SheetOption
            icon={<ScheduleIcon size={iconSize.sm} tone="textMuted" />}
            key={row.id}
            label={row.label}
            onPress={() => {
              model.onPick(laterTimeAtPress(row.id, row.at, Date.now()));
              onDone();
            }}
            selected={row.selected}
            sub={row.hint}
          />
        ) : row.kind === "custom" ? (
          <SheetOption
            icon={<ScheduleIcon size={iconSize.sm} tone="textMuted" />}
            key="custom"
            label={row.label}
            onPress={onCustom}
          />
        ) : (
          <SheetOption
            icon={<CloseIcon size={iconSize.sm} tone="textMuted" />}
            key="clear"
            label={row.label}
            onPress={() => {
              model.onClear?.();
              onDone();
            }}
          />
        ),
      )}
    </View>
  );
}
