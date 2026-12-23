import { useEffect } from "react";

import { BottomSheet } from "../../components/BottomSheet";
import { pickerSearchOffered, initialPickerFilter, type PickerProvider, type PickerSelection } from "./modelPickerLogic";
import {
  AccessRow,
  EffortRamp,
  FastRow,
  PickerRows,
  PickerSearch,
  ProviderChips,
  ProviderLine,
  usePickerView,
  type PickerEffort,
  type PickerFast,
} from "./ModelPickerParts";
import { copy } from "../../../../src/shared/copy";

/**
 * The model picker as a bottom sheet, for an open chat, which opens it from the
 * chat's page, and for a panel that an extension draws. New has it in a
 * pop-out over its composer (`ModelPickerPopout`).
 */
export function ModelPickerSheet({
  visible,
  onClose,
  title,
  providers,
  selection,
  onSelect,
  note,
  locked = false,
  effort,
  fast,
  access,
  onDismiss,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  providers: readonly PickerProvider[];
  selection: PickerSelection;
  onSelect: (next: PickerSelection) => void;
  /** A quiet line about the provider on screen, after its name: why its list cannot be picked from, or what a pick does. */
  note?: (cli: string) => string | null;
  /** The list is the record of what the chat runs, not a choice. */
  locked?: boolean;
  effort?: PickerEffort | null;
  fast?: PickerFast | null;
  /** The Access row: the preset, in its sheet a tap away. */
  access?: { label: string; onPress: () => void } | null;
  /** Once the sheet has gone: where another sheet opens from this one (`useSheetHandoff`). */
  onDismiss?: () => void;
}) {
  const view = usePickerView(providers, selection);
  const { show } = view;
  // Each opening starts on the picked CLI with nothing typed, as the desktop's
  // popover does.
  useEffect(() => {
    if (visible) show(initialPickerFilter(providers, selection));
    // Only on opening: a pick made in the sheet moves neither.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return (
    <BottomSheet closeLabel={copy.phone.conversations.modelPickerSheet.done} onClose={onClose} onDismiss={onDismiss} title={title} visible={visible}>
      {providers.length > 1 ? (
        <ProviderChips onChange={show} providers={providers} value={view.searching ? null : (view.railed?.cli ?? null)} />
      ) : null}
      {!view.searching && view.railed ? <ProviderLine note={note?.(view.railed.cli)} provider={view.railed} /> : null}
      {pickerSearchOffered(providers, locked) ? (
        <PickerSearch onChange={view.setQuery} title={title} value={view.query} />
      ) : null}
      <PickerRows locked={locked} onSelect={onSelect} rows={view.rows} searching={view.searching} selection={selection} />
      {effort?.levels.length ? <EffortRamp {...effort} /> : null}
      {fast ? <FastRow {...fast} /> : null}
      {access ? <AccessRow {...access} /> : null}
    </BottomSheet>
  );
}
