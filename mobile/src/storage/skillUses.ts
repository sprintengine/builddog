import { useEffect, useState } from "react";
import { File, Paths } from "expo-file-system";

import {
  readChatSkillUses,
  rememberChatSkillUse,
  type ChatSkillUse,
} from "../../../packages/conversation-timeline/src/public";

// The skills this phone put into a message, newest first, for the Skills
// sheet's Recent: this phone's own record, as the desktop keeps its own. One
// small file; a read that fails is no record, and a write that fails costs
// only the memory.

const file = () => new File(Paths.document, "skill-uses.json");
let uses: ChatSkillUse[] = [];
let loaded = false;
const listeners = new Set<(value: ChatSkillUse[]) => void>();

function publish(next: ChatSkillUse[], write: boolean): void {
  uses = next;
  for (const listener of listeners) listener(next);
  if (!write) return;
  try {
    file().write(JSON.stringify(next));
  } catch {
    // Only the memory is lost.
  }
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const stored = file();
    if (!stored.exists) return;
    void stored.text().then(
      (text) => {
        // A use made before the file was read stays at the front.
        const read = readChatSkillUses(JSON.parse(text));
        const fresh = new Set(uses.map((use) => use.name));
        publish([...uses, ...read.filter((use) => !fresh.has(use.name))], false);
      },
      () => undefined,
    );
  } catch {
    // No record yet, as a new phone has.
  }
}

/** A skill went into a message from this phone. */
export function rememberSkillUse(name: string, at = Date.now()): void {
  publish(rememberChatSkillUse(uses, name, at), true);
}

/** The skills this phone used, newest first. */
export function useSkillUses(): readonly ChatSkillUse[] {
  const [value, setValue] = useState(uses);
  useEffect(() => {
    load();
    listeners.add(setValue);
    setValue(uses);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
