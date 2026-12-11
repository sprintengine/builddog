// What BuildDog adds to the standing instructions of an agent that starts in a
// project, from an extension's `contributes.agentContext`: for each entry
// whose `match` the project holds, the entry's file under the extension's name,
// with `${match}` filled in. A test reads it from the extension's folder and a
// project folder of its own, so it sees what an agent would be given.

import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { agentContextSection } from './agent-contributions.js'
import type { ExtensionManifest } from './extension-manifest.js'

export type AgentContextForInput = {
  manifest: Pick<ExtensionManifest, 'name' | 'contributes'>
  /** The extension's folder, which holds extension.json. */
  extensionDir: string
  /** The folder that the agent starts in. */
  projectRoot: string
}

/** The sections an agent starting in `projectRoot` is given, in the order that extension.json lists them. */
export function agentContextFor(input: AgentContextForInput): string[] {
  const sections: string[] = []
  for (const entry of input.manifest.contributes.agentContext) {
    const matched = join(input.projectRoot, ...entry.match.split('/'))
    let folder: string
    try {
      folder = statSync(matched).isDirectory() ? matched : dirname(matched)
    } catch {
      continue
    }
    const text = readFileSync(join(input.extensionDir, ...entry.path.split('/')), 'utf8')
    sections.push(agentContextSection(input.manifest.name, text, folder))
  }
  return sections
}
