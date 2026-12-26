// What a permission asks to do, off the input its tool was given: the command,
// or the file or the address it is about. The rest of the input is for whoever
// wants it, behind Details.

/** The keys that say what a tool acts on, in the order they are read. */
const TARGETS = ["file_path", "path", "notebook_path", "url"] as const;

/** The tool or app that asks, where the words the request came with do not name it: an app may word its own request. */
export function requestTool(action: unknown, asked: string): string | null {
  const tool = typeof action === "string" ? action.trim() : "";
  return tool && !asked.includes(tool) ? tool : null;
}

export function requestFacts(input: unknown): { command?: string; target?: string; details?: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const read = input as Record<string, unknown>;
  const words = (key: string) => (typeof read[key] === "string" && read[key].trim() ? (read[key] as string) : undefined);
  const command = words("command");
  if (command) return { command };
  const key = TARGETS.find((each) => words(each));
  const rest = Object.keys(read).filter((each) => each !== key);
  return {
    ...(key ? { target: words(key)! } : {}),
    ...(rest.length ? { details: JSON.stringify(input, null, 2) } : {}),
  };
}
