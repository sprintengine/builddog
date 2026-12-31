import type { CommentedPicture } from "../../../../src/shared/chat-quotes";
import {
  ATTACHMENT_JPEG_QUALITY,
  ATTACHMENT_JPEG_SOURCE_QUALITY,
  MAX_ATTACHMENT_BYTES,
  scaledImageDimensions,
} from "../../../../src/shared/conversation-attachments";
import { drawRings, type RingCanvas } from "../../../../src/shared/picture-rings";

// Draws the rings of a person's comments on a copy of the picture that they
// are on. React Native draws no pictures of its own making, so it is done on
// a canvas in a hidden page (`PictureMarkerHost.tsx`), and this is its queue:
// one picture at a time. The page is told every step of the drawing, which
// `drawRings` gives here as it gives the desktop, so both draw the same rings.
//
// The page is given the picture's bytes and answers with those of the copy. No
// React Native here, so the regression suite drives it under Node.

export type MarkedPicture = { mediaType: string; dataBase64: string };

/** Runs one of the page's own functions; `null` when there is no page yet. */
export type MarkerPage = { run(script: string): void; reset(): void };

export const MARK_TIMEOUT_MS = 15_000;
/** How much of a picture goes into the page at a time. */
const PIECE = 500_000;

type Job = {
  id: number;
  dataUrl: string;
  rings: CommentedPicture["rings"];
  settle: (marked: MarkedPicture | null) => void;
};

/** `drawRings` as steps that another canvas can take: a call with its arguments, or a property with its value. */
export function ringSteps(size: { width: number; height: number }, rings: CommentedPicture["rings"]): [string, ...unknown[]][] {
  const steps: [string, ...unknown[]][] = [];
  const canvas = new Proxy(
    {},
    {
      get: (_target, name) => (...args: unknown[]) => void steps.push([String(name), ...args]),
      set: (_target, name, value) => {
        steps.push([String(name), value]);
        return true;
      },
    },
  ) as RingCanvas;
  drawRings(canvas, size, rings);
  return steps;
}

export function createPictureMarker(timeoutMs = MARK_TIMEOUT_MS) {
  const jobs: Job[] = [];
  const listeners = new Set<() => void>();
  let page: MarkerPage | null = null;
  let ready = false;
  let started: { id: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let serial = 0;
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const call = (name: string, ...args: unknown[]) =>
    page?.run(`window.${name}(${args.map((arg) => JSON.stringify(arg).replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029")).join(",")});true;`);

  function finish(marked: MarkedPicture | null) {
    const job = jobs.shift();
    if (started) clearTimeout(started.timer);
    started = null;
    job?.settle(marked);
    changed();
    next();
  }

  // Counted from when it is asked for: a page that never loads must not hold a message back.
  function next() {
    const job = jobs[0];
    if (!job) return;
    if (!started) {
      started = {
        id: job.id,
        timer: setTimeout(() => {
          ready = false;
          page?.reset();
          finish(null);
        }, timeoutMs),
      };
    }
    if (!ready) return;
    call("start", job.id);
    for (let at = 0; at < job.dataUrl.length; at += PIECE) call("piece", job.dataUrl.slice(at, at + PIECE));
    call("open");
  }

  return {
    /** A copy of the picture with its rings, or null when it could not be made. */
    mark(picture: MarkedPicture, rings: CommentedPicture["rings"]): Promise<MarkedPicture | null> {
      return new Promise((settle) => {
        jobs.push({
          id: ++serial,
          dataUrl: `data:${picture.mediaType};base64,${picture.dataBase64}`,
          rings,
          settle,
        });
        changed();
        if (jobs.length === 1) next();
      });
    },
    /** Whether anything waits to be drawn: the page is there only while it does. */
    wanted: () => jobs.length > 0,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    attach(given: MarkerPage) {
      page = given;
      ready = false;
    },
    detach(given: MarkerPage) {
      if (page !== given) return;
      page = null;
      ready = false;
    },
    /** A message from the page, as it arrived. */
    receive(raw: unknown) {
      let said: Record<string, unknown>;
      try {
        said = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (said.ready) {
        if (ready) return;
        ready = true;
        next();
        return;
      }
      const job = jobs[0];
      if (!job || said.id !== job.id) return;
      const { width, height, image } = said;
      if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0) {
        const size = scaledImageDimensions(width, height);
        const jpeg = job.dataUrl.startsWith("data:image/jpeg");
        call("draw", {
          ...size,
          steps: ringSteps(size, job.rings),
          encodings: [
            ...(jpeg ? [["image/jpeg", ATTACHMENT_JPEG_SOURCE_QUALITY]] : [["image/png"]]),
            ["image/jpeg", ATTACHMENT_JPEG_QUALITY],
          ],
          // Base64 is four characters for three bytes.
          most: Math.floor((MAX_ATTACHMENT_BYTES * 4) / 3),
        });
        return;
      }
      const found = typeof image === "string" ? /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+=*)$/u.exec(image) : null;
      finish(found ? { mediaType: found[1]!, dataBase64: found[2]! } : null);
    },
  };
}

export const pictureMarker = createPictureMarker();

/** The page: a canvas and nothing else. It may load a picture that it is handed, and reaches nothing. */
// not-copy-block: the source of a page that draws and is never seen.
export const PICTURE_MARKER_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'">
</head><body><script>
(function () {
  var id = 0, source = '', picture = null;
  var say = function (message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); };
  window.start = function (next) { id = next; source = ''; picture = null; };
  window.piece = function (part) { source += part; };
  window.open = function () {
    var mine = id, image = new Image();
    image.onload = function () {
      if (mine !== id) return;
      picture = image;
      source = '';
      if (!image.naturalWidth || !image.naturalHeight) say({ id: mine });
      else say({ id: mine, width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = function () { if (mine === id) say({ id: mine }); };
    image.src = source;
  };
  window.draw = function (job) {
    var answer = null;
    try {
      var canvas = document.createElement('canvas');
      canvas.width = job.width;
      canvas.height = job.height;
      var context = canvas.getContext('2d');
      context.drawImage(picture, 0, 0, job.width, job.height);
      job.steps.forEach(function (step) {
        if (typeof context[step[0]] === 'function') context[step[0]].apply(context, step.slice(1));
        else context[step[0]] = step[1];
      });
      job.encodings.some(function (encoding) {
        var url = canvas.toDataURL(encoding[0], encoding[1]);
        if (url.length - url.indexOf(',') - 1 > job.most) return false;
        answer = url;
        return true;
      });
    } catch (error) {}
    picture = null;
    say({ id: id, image: answer });
  };
  say({ ready: true });
})();
</script></body></html>`;
