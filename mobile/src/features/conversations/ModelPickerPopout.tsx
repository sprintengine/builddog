import { useState, type ReactNode } from "react";

import { CliLogo, iconSize } from "../../components/glyphs";
import { Popout, PopoutBack, PopoutSwitch } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import { DESKTOP_DEFAULT_LABEL, pickerSearchOffered, type PickerProvider, type PickerSelection } from "./modelPickerLogic";
import { AccessRow, EffortRamp, FastRow, PickerRows, PickerSearch, ProviderLine, usePickerView, type PickerEffort, type PickerFast } from "./ModelPickerParts";
import { copy } from "../../../../src/shared/copy";

const WIDTH = 296;
const words = copy.phone.conversations.newChatScreen;

/**
 * New's model picker, over the button that names the model. The provider switch
 * and the search stay at the top, and Reasoning, Fast and Access at the foot, while
 * the models scroll between them. Access is a page of its own. A choice leaves
 * the pop-out open, so that the model, its window, the effort and the access
 * can be set in one go.
 */
export function ModelPickerPopout({
  anchor,
  onClose,
  providers,
  selection,
  onSelect,
  effort,
  fast,
  access,
}: {
  anchor: Parameters<typeof Popout>[0]["anchor"];
  onClose: () => void;
  providers: readonly PickerProvider[];
  selection: PickerSelection;
  onSelect: (next: PickerSelection) => void;
  effort: PickerEffort | null;
  fast: PickerFast | null;
  /** The preset in use, and the rows that change it; `rows` is handed what goes back to the models. */
  access: { label: string; rows: (done: () => void) => ReactNode };
}) {
  const view = usePickerView(providers, selection);
  const [accessOpen, setAccessOpen] = useState(false);
  const place = { anchor, align: "right" as const, width: WIDTH, label: words.agentAndModel, onClose };
  if (accessOpen) {
    const back = () => setAccessOpen(false);
    return (
      <Popout {...place} head={<PopoutBack label={words.access2} onPress={back} />} onBack={back} page="access">
        {access.rows(back)}
      </Popout>
    );
  }
  const { railed, searching } = view;
  const several = providers.length > 1;
  const searchable = pickerSearchOffered(providers, false);
  // The switch names the provider already. The line is for one that another CLI runs.
  const line = !searching && railed && railed.providerLabel !== railed.label ? railed : null;
  return (
    <Popout
      {...place}
      foot={
        <>
          {effort?.levels.length ? <EffortRamp {...effort} /> : null}
          {fast ? <FastRow {...fast} /> : null}
          <AccessRow label={access.label} onPress={() => setAccessOpen(true)} />
        </>
      }
      head={
        several || searchable ? (
          <>
            {several ? (
              <PopoutSwitch
                label={copy.phone.conversations.modelPickerSheet.provider}
                onChange={view.show}
                options={providers.map((provider) => ({
                  value: provider.cli,
                  label: provider.label,
                  icon: <CliLogo cli={provider.cli} size={iconSize.xs} />,
                }))}
                value={searching ? null : (railed?.cli ?? null)}
              />
            ) : null}
            {searchable ? <PickerSearch onChange={view.setQuery} title={words.agentAndModel} value={view.query} /> : null}
          </>
        ) : null
      }
      headHasField={searchable}
      page={`models:${railed?.cli ?? ""}`}
    >
      {searching ? null : (
        // The phone's one choice that the desktop's picker has no row for: no
        // CLI at all, which leaves it to the desktop's last-used one.
        <SheetOption
          label={DESKTOP_DEFAULT_LABEL}
          onPress={() => onSelect({ cli: null, model: null })}
          selected={selection.cli === null}
          sub={words.desktopDefaultModel}
        />
      )}
      {line ? <ProviderLine provider={line} /> : null}
      <PickerRows onSelect={onSelect} rows={view.rows} searching={searching} selection={selection} />
    </Popout>
  );
}
