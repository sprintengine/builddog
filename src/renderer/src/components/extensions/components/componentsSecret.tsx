// A surface panel's SecretField: a box for a password or an API key that
// saves into the extension's own secrets. What is typed stays in this
// component until the person saves it, goes to the extension's BuildDog by a
// method of its own (`saveSecret`), and is then gone from here. It is never an
// edit or an action, so the panel cannot see it. The line under the box, which
// says where the value goes, is BuildDog's own words over the same sites that
// are sent with the value, so a panel cannot say one thing and save another.

import { useId, useState, type JSX } from 'react'

import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { copy } from '../../../../../shared/copy'
import { OutlineButton } from '../../ui/Buttons'
import { Input } from '../../ui/Input'
import { SECRET_INPUT_PROPS, secretSiteHosts } from '../../ui/secretInputProps'
import { Labelled } from './componentsControls'
import { callbackOf, useComponents } from './componentsContext'
import { isImeKey } from '../../../utils/imeKey'

const t = copy.extensions.secretField

export function SecretFieldView({ node }: { node: ComponentNode; path: string }): JSX.Element {
  const id = useId()
  const view = useComponents()
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { label, name, placeholder, saved, disabled } = node.props
  const sites = node.props.sites as string[]
  const callback = callbackOf(node.props.onSaved)
  const save = view.saveSecret
  const still = disabled === true || view.inert || !callback

  const send = async (): Promise<void> => {
    if (!save || !callback || still || saving || !typed.trim()) return
    setSaving(true)
    setProblem(null)
    const outcome = await save(callback, { name: String(name), sites, value: typed.trim() })
    setSaving(false)
    if (outcome.ok) setTyped('')
    else setProblem(outcome.message ?? t.notSaved)
  }

  return (
    <Labelled id={id} label={String(label ?? '')} hidden={false}>
      {save ? (
        <div className="flex items-center gap-2">
          <Input
            {...SECRET_INPUT_PROPS}
            id={id}
            aria-describedby={`${id}-line`}
            aria-invalid={problem !== null || undefined}
            value={typed}
            readOnly={view.inert || saving}
            disabled={disabled === true}
            placeholder={saved === true ? t.saved : typeof placeholder === 'string' ? placeholder : undefined}
            onChange={(event) => {
              setTyped(event.currentTarget.value)
              setProblem(null)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || isImeKey(event)) return
              event.preventDefault()
              void send()
            }}
          />
          <OutlineButton size="sm" disabled={still || saving || !typed.trim()} onClick={() => void send()}>
            {t.save}
          </OutlineButton>
        </div>
      ) : null}
      <p
        id={`${id}-line`}
        role={problem ? 'alert' : undefined}
        className={`text-meta ${problem ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--text-muted)]'}`}
      >
        {problem ?? (save ? t.onlySentTo(secretSiteHosts(sites)) : t.needsUpdate)}
      </p>
    </Labelled>
  )
}
