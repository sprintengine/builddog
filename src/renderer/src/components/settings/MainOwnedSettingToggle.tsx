import { useEffect, useState } from 'react'

import { SettingToggle } from './SettingsAtoms'

/**
 * A setting whose value main owns, because main is what acts on it with no
 * window to ask (the quit question, the keep-awake blocker). It is read from
 * main when the page opens, and every write answers with what main now holds.
 * Undefined until main has answered; a client with nothing of the kind, such
 * as a browser tab, has no `read` or answers null. `read` keeps one identity.
 */
export function useMainOwnedSetting<T>(
  read: (() => Promise<T>) | undefined,
  write: (next: T) => Promise<T>,
): { value: T | undefined; pending: boolean; change: (next: T) => void } {
  const [value, setValue] = useState<T>()
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!read) return
    let cancelled = false
    void read()
      .then((next) => {
        if (!cancelled) setValue(() => next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [read])
  const change = (next: T) => {
    setPending(true)
    setValue(() => next)
    void write(next)
      .then((held) => setValue(() => held))
      .catch(() => setValue(() => value))
      .finally(() => setPending(false))
  }
  return { value, pending, change }
}

/** A switch whose value main owns. A client that has none shows nothing. */
export function MainOwnedSettingToggle({
  label,
  description,
  read,
  write,
}: {
  label: string
  description?: string
  read: (() => Promise<boolean | null>) | undefined
  write: (enabled: boolean) => Promise<boolean | null>
}) {
  const { value, pending, change } = useMainOwnedSetting<boolean | null>(read, (next) => write(next === true))
  if (value == null) return null
  return <SettingToggle label={label} description={description} enabled={value} disabled={pending} onChange={change} />
}
