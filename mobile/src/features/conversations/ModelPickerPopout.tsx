import { useState, type ReactNode } from "react";

import { CliLogo, RemoteMachineGlyph, iconSize } from "../../components/glyphs";
import { Popout, PopoutBack, PopoutDivider } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import {
  DESKTOP_DEFAULT_LABEL,
  hasFastMode,
  modelLevels,
  modelSearchOffered,
  visiblePickerRows,
  type PickerProvider,
  type PickerSelection,
} from "./modelPickerLogic";
import { AccessRow, EffortRamp, FastRow, PickerRows, PickerSearch, ProviderLine } from "./ModelPickerParts";
import type { RecentSetup } from "./recentSetupLogic";
import { copy } from "../../../../src/shared/copy";

const WIDTH = 296;
const words = copy.phone.conversations.newChatScreen;

/** The access of a chat on one CLI, or on the desktop's default one (null). */
type Access = {
  label: (cli: string | null) => string;
  /** The rows that change it; `done` goes back to the page that led to them. */
  rows: (cli: string | null, done: () => void) => ReactNode;
};

/**
 * New's model picker, over the button that names the model, in two steps. The
 * first has the setups used last, each applied whole by one tap, and then the
 * CLIs. A CLI leads to its own models, with Reasoning, Fast and Access at the
 * foot. Looking at a CLI changes nothing: New moves to it once something on its
 * page is chosen. A choice there leaves the pop-out open, so that the model, its
 * window, the effort, the speed and the access can be set in one go. Access is
 * a page of its own.
 *
 * With one CLI and nothing recent there is nothing to choose first, so it
 * opens on that CLI's page, and Desktop default leads the models there.
 */
export function ModelPickerPopout({
  anchor,
  onClose,
  providers,
  selection,
  onSelect,
  effort,
  onEffort,
  fast,
  onFast,
  access,
  recents,
  onRecent,
}: {
  anchor: Parameters<typeof Popout>[0]["anchor"];
  onClose: () => void;
  /** The CLIs in the order that they are listed. */
  providers: readonly PickerProvider[];
  selection: PickerSelection;
  onSelect: (next: PickerSelection) => void;
  /** The effort in use; null is the CLI's own default. */
  effort: string | null;
  /** Sets the effort on a CLI, which New moves to when it is on another. */
  onEffort: (cli: string, next: string | null) => void;
  /** Whether the faster speed is on; null where it cannot be chosen, as for a schedule. */
  fast: boolean | null;
  /** Sets the speed on a CLI, which New moves to when it is on another. */
  onFast: (cli: string, on: boolean) => void;
  access: Access;
  recents: readonly (RecentSetup & { selected: boolean })[];
  onRecent: (recent: RecentSetup) => void;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const [query, setQuery] = useState("");
  const only = providers.length === 1 && recents.length === 0 ? providers[0] : null;
  const provider = only ?? providers.find((entry) => entry.cli === shown) ?? null;
  // The CLI that the foot is about: none while Desktop default is in use on a page that offers it.
  const about = provider && !(only && selection.cli === null) ? provider : null;
  const place = { anchor, align: "right" as const, width: WIDTH, label: words.agentAndModel, onClose };

  if (accessOpen) {
    const back = () => setAccessOpen(false);
    return (
      <Popout {...place} depth={2} head={<PopoutBack label={words.access2} onPress={back} />} onBack={back} page="access">
        {access.rows(about?.cli ?? null, back)}
      </Popout>
    );
  }

  const accessRow = <AccessRow label={access.label(about?.cli ?? null)} onPress={() => setAccessOpen(true)} />;
  // The phone's one choice that the desktop's picker has no row for: no CLI
  // at all, which leaves it to the desktop's last-used one.
  const desktopDefault = (
    <SheetOption
      icon={<RemoteMachineGlyph size={iconSize.sm} />}
      label={DESKTOP_DEFAULT_LABEL}
      onPress={() => onSelect({ cli: null, model: null })}
      selected={selection.cli === null}
      sub={words.desktopDefaultModel}
    />
  );

  if (!provider) {
    const ticked = recents.some((recent) => recent.selected);
    return (
      <Popout {...place} foot={selection.cli === null ? accessRow : null} page="setups">
        {recents.map((recent) => (
          <SheetOption
            icon={<CliLogo cli={recent.setup.cli} size={iconSize.sm} />}
            key={recent.key}
            label={recent.name}
            labelLines={1}
            onPress={() => onRecent(recent)}
            readAs={`${recent.name}, ${recent.detail}`}
            selected={recent.selected}
            sub={recent.detail}
          />
        ))}
        {recents.length ? <PopoutDivider /> : null}
        {providers.map((entry) => (
          <SheetOption
            current={!ticked && entry.cli === selection.cli}
            icon={<CliLogo cli={entry.cli} size={iconSize.sm} />}
            key={entry.cli}
            label={entry.label}
            onPress={() => {
              setQuery("");
              setShown(entry.cli);
            }}
            opens
          />
        ))}
        {desktopDefault}
      </Popout>
    );
  }

  const back = only ? undefined : () => setShown(null);
  const searchable = modelSearchOffered(provider);
  const { rows, searching } = visiblePickerRows([provider], { filter: provider.cli, query });
  // The foot is about the model in use, or on the page of another CLI about that one's default model.
  const inUse = selection.cli === provider.cli;
  const model = inUse ? selection.model : null;
  const levels = modelLevels(about, model);
  return (
    <Popout
      {...place}
      depth={1}
      foot={
        <>
          {levels.length ? (
            <EffortRamp
              defaultLevel={provider.defaultLevel}
              levels={levels}
              onChange={(next) => onEffort(provider.cli, next)}
              value={inUse ? effort : null}
            />
          ) : null}
          {fast !== null && hasFastMode(about, model) ? (
            <FastRow on={inUse && fast} onChange={(on) => onFast(provider.cli, on)} />
          ) : null}
          {accessRow}
        </>
      }
      head={
        back || searchable ? (
          <>
            {back ? (
              <PopoutBack icon={<CliLogo cli={provider.cli} size={iconSize.sm} />} label={provider.label} onPress={back} />
            ) : null}
            {searchable ? <PickerSearch onChange={setQuery} title={provider.label} value={query} /> : null}
          </>
        ) : null
      }
      headHasField={searchable}
      onBack={back}
      page={`models:${provider.cli}`}
    >
      {only && !searching ? desktopDefault : null}
      {/* The top names the CLI already. The line is for one that another CLI runs. */}
      {!searching && provider.providerLabel !== provider.label ? <ProviderLine provider={provider} /> : null}
      <PickerRows onSelect={onSelect} rows={rows} searching={searching} selection={selection} />
    </Popout>
  );
}
