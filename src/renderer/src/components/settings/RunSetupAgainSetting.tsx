import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { openFirstRunSetup } from '../setup/firstRunSetup'
import { OutlineButton } from '../ui/Buttons'
import { SettingRow } from '../ui/SettingRow'

const words = copy.settings.runSetupAgainSetting

// Settings → General: walk through first-run setup again. Setup is about this
// desktop, so a browser tab shows nothing here.
export function RunSetupAgainSetting() {
  if (!clientSupports('window-controls')) return null
  return (
    <SettingRow label={words.firstRunSetup} help={words.walkThroughTheSetupAgain}>
      <OutlineButton size="sm" onClick={() => void openFirstRunSetup()}>
        {words.runSetupAgain}
      </OutlineButton>
    </SettingRow>
  )
}
