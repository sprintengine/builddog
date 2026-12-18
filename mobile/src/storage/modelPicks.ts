import { File, Paths } from "expo-file-system";

import {
  normalizeModelPicks,
  recordModelPick,
  type ModelPicks,
  type PickerSelection,
} from "../features/conversations/modelPickerLogic";

// The model that this phone last picked on New for each desktop, so New opens
// on it the next time. One small file, not secret: device ids and model ids.
// A read that fails is no picks, and a write that fails costs only the memory.

const file = () => new File(Paths.document, "model-picks.json");

export async function loadModelPicks(): Promise<ModelPicks> {
  try {
    const stored = file();
    if (!stored.exists) return {};
    return normalizeModelPicks(JSON.parse(await stored.text()));
  } catch {
    return {};
  }
}

// Writes are chained so that two quick picks land in the order they were made.
let writing: Promise<unknown> = Promise.resolve();

/** Remember the pick on `deviceId`; no CLI forgets it. */
export function rememberModelPick(deviceId: string, selection: PickerSelection, effort: string | null): void {
  writing = writing.then(async () => {
    const next = recordModelPick(await loadModelPicks(), deviceId, selection, effort);
    try {
      file().write(JSON.stringify(next));
    } catch {
      // The memory is a convenience; a full disk must not stop the chat.
    }
  });
}
