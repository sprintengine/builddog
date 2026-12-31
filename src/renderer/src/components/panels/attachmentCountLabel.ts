import { copy } from '../../../../shared/copy'

/** How many images are attached, in words. In a file of its own, because the window needs it before it needs the strip. */
export function attachmentCountLabel(count: number): string {
  return copy.panels.composerAttachmentStrip.images(count)
}
