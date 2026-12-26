/** One desktop's answer about its scheduled agents: how many, or null while it has never said. */
export interface ScheduledAnswer {
  name: string;
  agents: number | null;
  failed: boolean;
}

/**
 * What the Scheduled screen draws. "None" is said only when a desktop has said
 * so: a desktop that did not answer is named, because silence is not an empty
 * list. One that answered before and has just missed a read keeps its rows.
 */
export function scheduledView({ loading, desktops }: { loading: boolean; desktops: readonly ScheduledAnswer[] }): {
  show: "loading" | "none" | "list" | "nothing";
  unreachable: string[];
} {
  if (loading) return { show: "loading", unreachable: [] };
  const unreachable = desktops.filter((desktop) => desktop.agents === null && desktop.failed).map((desktop) => desktop.name);
  if (desktops.some((desktop) => (desktop.agents ?? 0) > 0)) return { show: "list", unreachable };
  // A desktop that answered with none, or no desktop to ask at all.
  const said = desktops.length === 0 || (unreachable.length === 0 && desktops.some((desktop) => desktop.agents === 0));
  return { show: said ? "none" : "nothing", unreachable };
}
