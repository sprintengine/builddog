# Usage-limit providers

A usage-limit provider tells BuildDog how much of a plan or a budget the
person's agents have used. BuildDog draws it in the same places as the limits
of a Claude Code or Codex subscription: the meter beside the model picker, the
Usage page, and `getUsageLimitsService` for other extensions.

Claude Code and Codex report their own limits only on a subscription. An
agent that runs on a key, for example through an organisation's gateway, has
a budget of some other kind, such as a number of tokens a day or an amount of
money a month. Only the organisation's own service knows how much of it is
left. A provider is a worker extension that asks that service.

The worker runs on the machine that BuildDog's server runs on, so a provider
covers the chats that run there. Install it on each machine whose chats you
want it for: a WSL distribution's BuildDog keeps its own limits.

## Declaring a provider

List each provider in extension.json, worker tier only, with the
`limits:provide` permission:

```json
{
  "tier": "worker",
  "main": "src/main.ts",
  "permissions": ["limits:provide", "secrets:own"],
  "contributes": {
    "usageLimitsProviders": [
      {
        "id": "team-budget",
        "name": "Team budget",
        "runtimes": ["claude-code", "codex"],
        "read": "readUsageLimits",
        "refreshSeconds": 600
      }
    ]
  }
}
```

- `id` names the provider within the extension.
- `name` is what the person reads in the extension's listing.
- `runtimes` lists the agent runtimes whose limits it reports:
  `claude-code`, `codex` or both. Two providers in one extension cannot cover
  the same runtime.
- `read` names the worker method that answers the limits.
- `refreshSeconds` (optional) is how often BuildDog calls `read`, from 60 to
  3600 seconds. It is 300 when you leave it out.

## Serving the method

Register the method with `studio.registerMethods`, as any worker method is
registered. `usageLimitsProviderMethods` builds the registration for you: it
answers what your function returns, and answers an error that your function
throws as a failure, whose message goes to the server's log.

```ts
import { getSecretsService, usageLimitsProviderMethods, type MainHost } from '@builddog/extension-sdk'

export function activate(studio: MainHost): void {
  const secrets = getSecretsService(studio)
  studio.registerMethods(
    usageLimitsProviderMethods({
      read: async () => {
        const response = await secrets.fetchWithSecret('quota-key', 'https://quota.example.com/api/usage', {
          placement: { header: 'Authorization', scheme: 'Bearer' },
        })
        if (!response.ok) throw new Error(`The quota service could not be reached: ${response.message}`)
        if (response.status !== 200) throw new Error(`The quota service answered ${response.status}.`)
        const { used, limit, resetsAt } = JSON.parse(response.body) as { used: number; limit: number; resetsAt: string }
        const window = {
          id: 'daily',
          label: 'Daily tokens',
          usedPercent: (used / limit) * 100,
          resetsAt: Date.parse(resetsAt),
          durationMs: 24 * 60 * 60 * 1000,
        }
        return {
          limits: [
            { runtime: 'claude-code', plan: 'Team budget', windows: [window] },
            { runtime: 'codex', plan: 'Team budget', windows: [window] },
          ],
        }
      },
    }),
  )
}
```

A budget that both runtimes share is the same window in both readings, as
above. Keep the service's credential with `getSecretsService` (the `brokers`
topic), so that the extension never holds it in its own code or settings.

## read

BuildDog calls `read` with no params, and takes back:

```ts
{
  limits: Array<{
    runtime: 'claude-code' | 'codex' // one that extension.json lists
    plan?: string // drawn after the runtime's name: "Claude Code · Team budget"
    windows: Array<{
      id: string // stable from one reading to the next: `daily`, `monthly-budget`
      label: string // what the person reads beside the meter
      usedPercent: number | null // 0 to 100, and it may pass 100; null when the service does not say
      resetsAt?: number | null // when it resets, in epoch milliseconds
      durationMs?: number // how long the window is, so the meter can mark the pace
      scope?: 'model' // a limit on one model's use only
      model?: string // the model family that a `model` window meters: `opus`
      status?: 'allowed' | 'warning' | 'rejected'
    }>
  }>
}
```

BuildDog calls it when the worker starts, after every `refreshSeconds`, and
whenever the extension is switched on, updated or approved again. It waits 30
seconds (`USAGE_LIMITS_READ_TIMEOUT_MS`) for an answer.

- A reading is whole each time. A window that it leaves out is gone, and a
  runtime that it leaves out has no reading from the provider until the next
  one names it.
- A reading replaces what the runtime's CLI reports. When the provider goes
  away (it is uninstalled or switched off, or its permission is taken back),
  the CLI's readings show again.
- When `read` fails, takes too long, or answers something that BuildDog does
  not take, BuildDog keeps the last reading and tries again within a minute.
  It writes why to the server's log. An old reading is drawn with its age.
- BuildDog does not keep a provider's reading when it stops. The provider
  reads again as its worker starts.

## When a limit is full

While a window that meters every turn is full, BuildDog takes the runtime to
be limited until the window resets, as it does with a subscription's window.
What BuildDog sends to a chat by itself waits for the reset: a message
scheduled to go once the limit lifts, a pull request's wake of its chat, and
the resume of a sub-agent that failed meanwhile. `getUsageLimitsService` says
that the runtime is held back, and until when. A message that the person
sends still goes.

A window is full when its status is `rejected`, or when it reads 100% or more
and says no status. Say `status: 'warning'` for a window that is full but
still lets turns through, such as an overage that the organisation pays for.
Say `rejected` for one that refuses turns before it reads 100%. A window with
`scope: 'model'` meters only the chats on the model that it names, and never
makes the whole runtime limited.

Because of this, `limits:provide` is a permission that the person looks at
twice when they approve it: what the provider says is full holds back the
messages that BuildDog would send by itself.

## Testing

`usageLimitsReadResultProblem(result, runtimes)` answers why BuildDog would
refuse a reading, or null when it takes it. Call it in your tests on what
your `read` answers:

```ts
import { usageLimitsReadResultProblem } from '@builddog/extension-sdk'

expect(usageLimitsReadResultProblem(await read(), ['claude-code', 'codex'])).toBeNull()
```
