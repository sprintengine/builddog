import { clientPlatform } from '../clientCapabilities'
import { platformKeybindingsFromApiPlatform, renderKeybinding } from './keybindings'

/**
 * A fixed chord as the keyboard in front of the person prints it: "⌘D" on a
 * Mac, "Ctrl+D" elsewhere. Every hint for a key that is not a command of its
 * own goes through here, so that no menu writes the glyphs by hand. A command
 * a person can rebind takes `getEffectiveKeybindingLabel` instead.
 *
 * Call it while drawing, never once at module load: the preload may publish
 * `window.api` after the module is first evaluated.
 */
export function chordLabel(chord: string, platform: string = clientPlatform()): string {
  return renderKeybinding(chord, platformKeybindingsFromApiPlatform(platform))
}
