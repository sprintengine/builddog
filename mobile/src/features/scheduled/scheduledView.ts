/** One desktop's answer about its scheduled agents: how many, or null while it has never said. */
export interface ScheduledAnswer {
  name: string;
  agents: number | null;
  failed: boolean;
  /** What to update, where that is why it can't be read. */
  update?: string | null;
}

/**
 * What the Scheduled screen draws. "None" is said only when a desktop has said
 * so: a desktop that did not answer is named, because silence is not an empty
 * list, and one that speaks another version says what to update instead. One that answered before and has just missed a read keeps its rows.
 */
export function scheduledView({ loading, desktops }: { loading: boolean; desktops: readonly ScheduledAnswer[] }): {
  show: "loading" | "none" | "list" | "nothing";
  unreachable: string[];
  updates: string[];
} {
  if (loading) return { show: "loading", unreachable: [], updates: [] };
  const silent = desktops.filter((desktop) => desktop.agents === null && desktop.failed);
  const unreachable = silent.filter((desktop) => !desktop.update).map((desktop) => desktop.name);
  const updates = silent.flatMap((desktop) => desktop.update ?? []);
  if (desktops.some((desktop) => (desktop.agents ?? 0) > 0)) return { show: "list", unreachable, updates };
  // A desktop that answered with none, or no desktop to ask at all.
  const said = desktops.length === 0 || (silent.length === 0 && desktops.some((desktop) => desktop.agents === 0));
  return { show: said ? "none" : "nothing", unreachable, updates };
}

/** What is being done to each schedule, by its row: one at a time for a schedule, and any number of schedules at once. */
export type ActingRows<Action> = Readonly<Record<string, Action>>;

/** With this row busy too, or null while it is busy already. */
export function rowActing<Action>(acting: ActingRows<Action>, key: string, action: Action): ActingRows<Action> | null {
  return key in acting ? null : { ...acting, [key]: action };
}

export function rowDone<Action>(acting: ActingRows<Action>, key: string): ActingRows<Action> {
  const { [key]: _done, ...rest } = acting;
  return rest;
}
