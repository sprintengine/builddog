// The command palette's rows for applying a layout template to the chat in
// front, one row for each template: those that ship with the app, then the
// saved ones, as View ▸ Layout lists them. A window whose app menu does not
// show (on Windows and Linux, and in a browser tab) applies them from here.
//
// Store-free: the palette hands over the templates and the apply, so the rows
// are testable without a window.

import type { ChatLayoutTemplate } from '../../../../shared/workspace'
import { layoutTemplateChoices } from '../workspace/pane/layoutTemplates'
import type { PaletteCommand } from './paletteProvider'
import { copy } from '../../../../shared/copy'

// not-copy: these are search words that the palette matches a typed query against, and nothing shows them.
const KEYWORDS = 'layout template arrange tools panes apply'

export function layoutTemplatePaletteCommands(
  saved: readonly ChatLayoutTemplate[],
  apply: (templateId: string) => void,
): Omit<PaletteCommand, 'group'>[] {
  return layoutTemplateChoices(saved).map((template) => ({
    id: `layout.template.apply.${template.id}`,
    label: copy.palette.layoutTemplateCommands.applyLayout(template.name),
    searchLabel: template.name,
    keywords: KEYWORDS,
    run: () => apply(template.id),
  }))
}
