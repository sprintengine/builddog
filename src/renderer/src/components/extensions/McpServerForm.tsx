import React, { useId, useState } from 'react'

import type { McpServerInput, McpServerValue } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import type { McpServerConfig } from '../../../../shared/electron-api'
import { shownArgumentLine } from '../../../../shared/mcp/argument-line'
import { isWslHostId } from '../../../../shared/execution-host'
import { NEW_SERVER_CLIENTS, terminalsWithoutSecrets } from '../../../../shared/mcp/terminal-secrets'
import { useExecutionHosts } from '../../hooks/useExecutionHosts'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { agentSettingsApi } from '../../studio/agentSettings'
import { Checkbox, CloseIconButton, Field, GhostButton, InlineNotice, Input, OutlineButton, PrimaryButton } from '../ui'
import { plainReason } from '../../utils/reportFailure'
import { extensionsFailed } from './extensionsFailed'

// The one form for an MCP server of the person's, to add it and to change it
// (Extensions ▸ MCP servers). A web address in its first box makes it a server
// that is reached, with headers; anything else is a command that starts it,
// with arguments and variables. The Studio seals a secret as it saves it and
// sends back its name alone, so a saved one can be replaced or removed here and
// never read. What a plugin's server runs is the plugin's to say, so only its
// values are here.

const words = copy.extensions.mcpServerForm

/** `saved`: the value is with the Studio, and stays until another is typed over it. */
type Draft = { key: number; name: string; value: string; secret: boolean; saved: boolean }

const isAddress = (text: string): boolean => /^https?:\/\//iu.test(text.trim())

function drafts(plain: Record<string, string> = {}, saved: string[] = [], bare: string[] = []): Draft[] {
  const named = new Set([...saved, ...Object.keys(plain)])
  return [
    ...saved.map((name) => ({ name, value: '', secret: true, saved: true })),
    ...Object.entries(plain).flatMap(([name, value]) =>
      saved.includes(name) ? [] : [{ name, value, secret: false, saved: false }],
    ),
    ...bare.filter((name) => !named.has(name)).map((name) => ({ name, value: '', secret: true, saved: false })),
  ].map((draft, key) => ({ key, ...draft }))
}

/** A box that was left empty is the saved value, or no value at all. */
function valuesOf(rows: readonly Draft[]): McpServerValue[] {
  return rows
    .filter((row) => row.name.trim() || row.value)
    .map(({ name, value, secret, saved }) => ({
      name: name.trim(),
      ...(value ? { value } : {}),
      ...(saved || (secret && value) ? { secret: true } : {}),
    }))
}

export function McpServerForm({
  server,
  onClose,
}: {
  /** The server to change; absent for a new one. */
  server?: McpServerConfig
  onClose: () => void
}): React.JSX.Element {
  const id = useId()
  const fromPlugin = server?.source === 'source'
  const [name, setName] = useState(server?.name ?? '')
  const [target, setTarget] = useState(server?.url ?? server?.command ?? '')
  const [argsLine, setArgsLine] = useState(() => (server ? shownArgumentLine(server) : ''))
  const [tokenVariable, setTokenVariable] = useState(server?.url ? (server.envVarNames?.[0] ?? '') : '')
  const [variables, setVariables] = useState(() =>
    server?.url ? [] : drafts(server?.env, server?.savedEnvNames, server?.envVarNames),
  )
  const [headers, setHeaders] = useState(() => drafts(server?.headers, server?.savedHeaderNames))
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const reached = isAddress(target)
  // A plugin's server keeps every value that the person types as a secret.
  const plain = (reached ? server?.headers : server?.env) ?? {}
  const secrets = (reached ? headers : variables).filter(
    (row) => row.saved || (row.value && (row.secret || (fromPlugin && plain[row.name] !== row.value))),
  )

  const submit = async (): Promise<void> => {
    const input: McpServerInput = {
      ...(server ? { id: server.id } : {}),
      name,
      ...(reached ? { url: target } : { command: target, argsLine }),
      env: reached
        ? [tokenVariable, ...(server?.url ? (server.envVarNames ?? []).slice(1) : [])]
            .filter((each) => each.trim())
            .map((each) => ({ name: each }))
        : valuesOf(variables),
      headers: reached ? valuesOf(headers) : [],
    }
    setSaving(true)
    setProblem(null)
    try {
      const result = await agentSettingsApi.mcpServersSave(input)
      if (result.ok) return onClose()
      setProblem(plainReason(extensionsFailed.couldNotSaveMcpServer, result.message))
    } catch (error) {
      setProblem(plainReason(extensionsFailed.couldNotSaveMcpServer, error))
    }
    setSaving(false)
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!saving) void submit()
      }}
    >
      {fromPlugin ? null : (
        <>
          <Field label={words.name} htmlFor={`${id}-name`}>
            <Input
              value={name}
              autoFocus={!server}
              maxLength={100}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field label={words.commandOrAddress} htmlFor={`${id}-target`}>
            <Input
              value={target}
              placeholder={words.commandOrAddressExample}
              className="font-mono"
              spellCheck={false}
              onChange={(event) => setTarget(event.currentTarget.value)}
            />
          </Field>
          {reached ? null : (
            <Field label={words.arguments} htmlFor={`${id}-arguments`}>
              <Input
                value={argsLine}
                placeholder={words.argumentsExample}
                className="font-mono"
                spellCheck={false}
                onChange={(event) => setArgsLine(event.currentTarget.value)}
              />
            </Field>
          )}
        </>
      )}
      {reached ? (
        <Values label={words.headers} add={words.addHeader} rows={headers} onChange={setHeaders} plugin={fromPlugin} />
      ) : (
        <Values
          label={words.variables}
          help={words.variablesHelp}
          add={words.addVariable}
          rows={variables}
          onChange={setVariables}
          plugin={fromPlugin}
        />
      )}
      {reached && !fromPlugin ? (
        <Field label={words.tokenVariable} htmlFor={`${id}-token`} help={words.tokenVariableHelp}>
          <Input
            value={tokenVariable}
            className="font-mono"
            spellCheck={false}
            onChange={(event) => setTokenVariable(event.currentTarget.value)}
          />
        </Field>
      ) : null}
      <p className="text-meta text-[color:var(--text-muted)]">{words.whenItTakesEffect}</p>
      {secrets.length > 0 ? (
        <TerminalsWithoutSecrets
          clients={server?.clients ?? NEW_SERVER_CLIENTS}
          variables={reached ? [] : secrets.map((row) => row.name.trim())}
        />
      ) : null}
      {problem ? (
        <InlineNotice noAction="control-beside" tone="error">
          {problem}
        </InlineNotice>
      ) : null}
      <div className="flex items-center gap-2">
        <PrimaryButton size="sm" type="submit" disabled={saving || !name.trim() || !target.trim()}>
          {server ? words.save : words.add}
        </PrimaryButton>
        <GhostButton size="sm" onClick={onClose}>
          {words.cancel}
        </GhostButton>
      </div>
    </form>
  )
}

/** Says which terminals on this computer start the server without its secrets; nothing when all get them. */
function TerminalsWithoutSecrets({
  clients,
  variables,
}: {
  clients: readonly string[]
  variables: readonly string[]
}): React.JSX.Element | null {
  const clis = useWorkspaceStore((state) => state.pluginCatalogEntries)
  const wsl = useExecutionHosts({ all: true }).listing?.hosts.some((host) => isWslHostId(host.id)) ?? false
  const { always, withConnectors } = terminalsWithoutSecrets(clis, clients, variables)
  if (always.length + withConnectors.length === 0 && !wsl) return null
  return (
    <p className="text-meta text-[color:var(--text-muted)]">
      {words.terminalsWithoutSecrets(always, withConnectors, wsl)}
    </p>
  )
}

/** The variables or the headers, one to a row. */
function Values({
  label,
  help,
  add,
  rows,
  onChange,
  plugin,
}: {
  label: string
  help?: string
  add: string
  rows: Draft[]
  onChange: (rows: Draft[]) => void
  /** A plugin's server: whatever the person types is kept as a secret, so its next update cannot undo it. */
  plugin: boolean
}): React.JSX.Element {
  const change = (key: number, patch: Partial<Draft>): void =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  return (
    <Field label={label} help={help}>
      <div role="group" aria-label={label} className="space-y-2">
        {rows.map((row) => (
          <div key={row.key} className="flex items-center gap-2">
            <Input
              value={row.name}
              aria-label={words.valueName}
              placeholder={words.valueName}
              className="font-mono"
              spellCheck={false}
              readOnly={row.saved}
              onChange={(event) => change(row.key, { name: event.currentTarget.value })}
            />
            <Input
              type={row.secret ? 'password' : 'text'}
              autoComplete="off"
              value={row.value}
              aria-label={words.valueOf(row.name)}
              placeholder={row.saved ? words.saved : words.value}
              className="font-mono"
              spellCheck={false}
              onChange={(event) => change(row.key, { value: event.currentTarget.value })}
            />
            {row.saved || plugin || !row.value ? null : (
              <Checkbox
                checked={row.secret}
                label={words.secret}
                ariaLabel={words.secretOf(row.name)}
                className="shrink-0"
                onChange={(secret) => change(row.key, { secret })}
              />
            )}
            <CloseIconButton
              aria-label={words.removeValue(row.name)}
              onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
            />
          </div>
        ))}
        <OutlineButton
          size="sm"
          onClick={() =>
            onChange([
              ...rows,
              { key: Math.max(-1, ...rows.map((row) => row.key)) + 1, name: '', value: '', secret: true, saved: false },
            ])
          }
        >
          {add}
        </OutlineButton>
      </div>
    </Field>
  )
}
