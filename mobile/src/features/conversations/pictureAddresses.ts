import { visualKey } from "../../../../src/shared/chat-quotes";

// Where on the phone each picture is that a chat drew, by the key that a
// comment on it carries. The comment says which picture it is on and not where
// that is, and its marked copy is made from the picture (`markedPictures.ts`).

const MAX_NOTED = 200;
const noted = new Map<string, string>();

export function notePictureAt(uri: string): void {
  const key = visualKey(uri);
  noted.delete(key);
  noted.set(key, uri);
  if (noted.size > MAX_NOTED) noted.delete(noted.keys().next().value!);
}

export const pictureAt = (key: string): string | undefined => noted.get(key);
