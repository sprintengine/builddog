import { Fragment, useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import type { ConversationImportSession } from '../../../../../shared/electron-api'
import { windowChatStores } from '../../../studio/chatStores'
import { basename } from '../../../utils/paths'
import { ChevronDownIcon } from '../../AppIcons'
import { describeImportResult, IMPORT_SOURCE_LABEL, sessionKey } from '../../onboarding/conversationImport'
import { IconButton } from '../../ui/Buttons'
import { CheckboxBox } from '../../ui/Checkbox'
import { LinkButton } from '../../ui/LinkButton'
import { RowButton } from '../../ui/RowButton'
import { SetupCard, SetupNote, SetupRow, SetupTick } from '../parts'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import {
  defaultChatSelection,
  groupSessionsByAge,
  groupTickState,
  withGroup,
  withSession,
  type ChatAgeGroup,
} from './importedChats'
import { useSetupImportScan } from './useSetupImportScan'

// The chats step: the sessions that Claude Code and Codex saved, in four
// groups by age, each with an example title, a count and a tick. The last
// thirty days start ticked. A group opens to tick its chats one by one, and
// Bring none unticks them all. Continue brings the ticked ones in through the
// same import that Settings uses (onboarding/conversationImport.ts).

const words = copy.setup.chats

const GROUP_NAME: Record<ChatAgeGroup, string> = {
  today: words.today,
  week: words.thisWeek,
  month: words.thisMonth,
  older: words.older,
}

function ChatsBody() {
  const scan = useSetupImportScan()
  const groups = useMemo(() => (scan.status === 'ready' ? groupSessionsByAge(scan.folders, Date.now()) : []), [scan])
  // Null until the person changes a tick: the usual answer follows the scan until then.
  const [chosen, setChosen] = useSetupState<string[] | null>('chats.selected', null)
  const [openGroup, setOpenGroup] = useSetupState<ChatAgeGroup | null>('chats.open', null)
  const [importError, setImportError] = useState<string | null>(null)
  const selectedList = chosen ?? defaultChatSelection(groups)
  const selected = new Set(selectedList)
  const count = groups.reduce(
    (total, row) => total + row.sessions.filter((session) => selected.has(sessionKey(session))).length,
    0,
  )

  useSetupContinue(async () => {
    // Continue while the scan is still reading waits for it, so the usual answer is not lost.
    if (scan.status === 'loading') return false
    const sessions = groups
      .flatMap((row) => row.sessions)
      .filter((session) => selected.has(sessionKey(session)))
      .map(({ source, sessionId }) => ({ source, sessionId }))
    if (sessions.length === 0) return
    setImportError(null)
    const stores = windowChatStores()
    if (!stores) {
      setImportError(copy.onboarding.conversationImportPicker.thisWindowCantReachBuildDog)
      return false
    }
    const result = await stores.importConversations({ sessions })
    // Some chats came across: go on. Settings can bring in the rest later.
    if (result.ok && (result.imported.length > 0 || result.failed.length === 0)) return
    const said = describeImportResult(result)
    setImportError(said.description ? `${said.title} ${said.description}` : said.title)
    return false
  })

  if (scan.status === 'loading') return <SetupNote>{words.looking}</SetupNote>
  if (scan.status === 'error') return <SetupNote>{words.scanFailed(scan.message)}</SetupNote>
  if (groups.length === 0) return <SetupNote>{words.nothingToBring}</SetupNote>

  const tickSession = (session: ConversationImportSession, on: boolean) =>
    setChosen(withSession(selectedList, sessionKey(session), on))

  return (
    <>
      <SetupCard>
        {groups.map((row) => {
          const state = groupTickState(row.sessions, selected)
          const open = openGroup === row.group
          const name = GROUP_NAME[row.group]
          return (
            <Fragment key={row.group}>
              <div className="setup-row !gap-0 !p-0">
                <RowButton
                  density="bleed"
                  className="setup-row"
                  role="checkbox"
                  aria-checked={state === 'mixed' ? 'mixed' : state}
                  onClick={() => setChosen(withGroup(selectedList, row.sessions, state !== true))}
                >
                  <span className="setup-row-text">
                    <span className="setup-row-title">{name}</span>
                    <span className="setup-row-description">{row.sessions[0]?.title}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{row.sessions.length}</span>
                  <span className="setup-tick">
                    <CheckboxBox checked={state === true} indeterminate={state === 'mixed'} />
                  </span>
                </RowButton>
                <IconButton
                  size="sm"
                  className="mr-[var(--sem-space-lg)] shrink-0"
                  aria-expanded={open}
                  aria-label={words.chooseOneByOne(name)}
                  onClick={() => setOpenGroup(open ? null : row.group)}
                >
                  <ChevronDownIcon
                    className={`size-icon-sm transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none ${
                      open ? 'rotate-180' : ''
                    }`}
                  />
                </IconButton>
              </div>
              {open
                ? row.sessions.map((session) => {
                    const on = selected.has(sessionKey(session))
                    return (
                      <SetupRow
                        key={sessionKey(session)}
                        title={<span className="font-normal">{session.title}</span>}
                        description={words.sessionPlace(
                          IMPORT_SOURCE_LABEL[session.source],
                          basename(session.folderPath) || session.folderPath,
                        )}
                        trailing={
                          <>
                            <SetupTick checked={on} />
                            {/* The group's chevron column, held empty, so the ticks line up. */}
                            <span aria-hidden="true" className="size-control-xs shrink-0" />
                          </>
                        }
                        checked={on}
                        onClick={() => tickSession(session, !on)}
                      />
                    )
                  })
                : null}
            </Fragment>
          )
        })}
      </SetupCard>

      {importError ? <SetupNote>{importError}</SetupNote> : null}

      <div className="flex items-baseline gap-4">
        <SetupNote>{count > 0 ? words.willArrive(count) : words.noneWillArrive}</SetupNote>
        {count > 0 ? (
          <LinkButton ink="quiet" underline="never" size="inherit" className="ml-auto" onClick={() => setChosen([])}>
            {words.bringNone}
          </LinkButton>
        ) : null}
      </div>
    </>
  )
}

export const step: SetupStep = { words: copy.setup.chats, Body: ChatsBody }
