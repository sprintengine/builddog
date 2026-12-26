import { useEffect, useState, type ReactNode } from "react";

import { BottomSheet } from "../../components/BottomSheet";
import { pickControlsShown, pickerSearchOffered, initialPickerFilter, type PickerProvider, type PickerSelection } from "./modelPickerLogic";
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
 * The model picker as a bottom sheet: for New, for an open chat, and for a panel
 * that an extension draws, so that the choice is made the same way everywhere.
 *
 * The effort, the speed and the access are about the model in use, so they are
 * drawn only beside it: on the page of another provider they would read as that
 * provider's own.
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
  lead,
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
  /** New's first page, under a chip before the providers': whole setups. `open` has the sheet open on it. */
  lead?: { label: string; icon: ReactNode; open: boolean; rows: ReactNode } | null;
  /** Once the sheet has gone: where another sheet opens from this one (`useSheetHandoff`). */
  onDismiss?: () => void;
}) {
  const view = usePickerView(providers, selection);
  const { show } = view;
  const [leading, setLeading] = useState(lead?.open === true);
  // Each opening starts on the picked CLI with nothing typed, as the desktop's
  // popover does.
  useEffect(() => {
    if (!visible) return;
    show(initialPickerFilter(providers, selection));
    setLeading(lead?.open === true);
    // Only on opening: a pick made in the sheet moves neither.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const onLead = leading && !!lead && !view.searching;
  const aboutPick = pickControlsShown({ onLead, searching: view.searching, page: view.railed?.cli ?? null, selection });
  const showProvider = (cli: string) => {
    setLeading(false);
    show(cli);
  };
  // A search reaches every provider, so clearing it goes to the page of what was
  // picked in it, not back to a page that shows no pick.
  const pick = (next: PickerSelection) => {
    if (view.searching && next.cli) {
      setLeading(false);
      view.turnTo(next.cli);
    }
    onSelect(next);
  };

  return (
    <BottomSheet closeLabel={copy.phone.conversations.modelPickerSheet.done} onClose={onClose} onDismiss={onDismiss} title={title} visible={visible}>
      {providers.length > 1 || (lead && providers.length > 0) ? (
        <ProviderChips
          lead={
            lead
              ? {
                  label: lead.label,
                  icon: lead.icon,
                  on: onLead,
                  onPress: () => {
                    setLeading(true);
                    show(view.railed?.cli ?? null);
                  },
                }
              : null
          }
          onChange={showProvider}
          providers={providers}
          value={view.searching || onLead ? null : (view.railed?.cli ?? null)}
        />
      ) : null}
      {!view.searching && !onLead && view.railed ? <ProviderLine note={note?.(view.railed.cli)} provider={view.railed} /> : null}
      {pickerSearchOffered(providers, locked) ? (
        <PickerSearch onChange={view.setQuery} title={title} value={view.query} />
      ) : null}
      {onLead ? (
        lead.rows
      ) : (
        <PickerRows locked={locked} onSelect={pick} rows={view.rows} searching={view.searching} selection={selection} />
      )}
      {aboutPick && effort?.levels.length ? <EffortRamp {...effort} /> : null}
      {aboutPick && fast ? <FastRow {...fast} /> : null}
      {aboutPick && access ? <AccessRow {...access} /> : null}
    </BottomSheet>
  );
}
