import { createContext, type ReactNode } from "react";

/** What the chat around a reply does with the files and pictures that the reply names. */
export type ReplyFiles = {
  /** Opens the file that a link names. False for a link that names none, or where the file cannot be read. */
  open(href: string): boolean;
  /**
   * Draws a picture that the reply names, or null where it cannot be shown.
   * `message` tells the reply from the chat's others: each one reads its
   * pictures for itself, since an agent often writes a new one over the old.
   */
  picture(src: string, alt: string, message: string): ReactNode | null;
};

/** Reaches a reply's pictures by context, so that new files redraw the pictures and parse nothing again. */
export const ReplyFilesContext = createContext<{ files: ReplyFiles; message: string } | null>(null);
