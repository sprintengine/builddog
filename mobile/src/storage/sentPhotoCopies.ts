import { File, Paths } from "expo-file-system";

import {
  restoreUploadSources,
  subscribeUploadSources,
  uploadSourceEntries,
} from "../features/conversations/uploadSources";
import { restoreSentPhotos, sentPhotoEntries, subscribeSentPhotos } from "../features/conversations/sentPhotos";

// Where on this phone each photo it sent is, by upload id, kept across
// restarts so its message still shows the photo from here. One small file,
// not secret: ids and the picker's cache paths. A read that fails is no
// copies, and a write that fails costs only a thumbnail after a restart.
// Beside it, what an upload is made again from (`uploadSources.ts`).

const file = () => new File(Paths.document, "sent-photos.json");
const uploads = () => new File(Paths.document, "uploads.json");
let started = false;

/** Restore the kept copies, then keep the file in step with them. Once per run. */
export function startSentPhotoCopies(): void {
  if (started) return;
  started = true;
  void keepInStep(file, restoreSentPhotos, sentPhotoEntries, subscribeSentPhotos);
  void keepInStep(uploads, restoreUploadSources, uploadSourceEntries, subscribeUploadSources);
}

async function keepInStep(
  file: () => File,
  restore: (entries: unknown) => void,
  entries: () => unknown,
  subscribe: (listener: () => void) => void,
): Promise<void> {
  try {
    const stored = file();
    if (stored.exists) restore(JSON.parse(await stored.text()));
  } catch {
    // Unreadable is empty.
  }
  subscribe(() => {
    try {
      file().write(JSON.stringify(entries()));
    } catch {
      // A full disk must not stop the chat.
    }
  });
}
