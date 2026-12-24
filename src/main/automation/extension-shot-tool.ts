import { isAbsolute } from 'node:path'

import { isGuestDevice, toolError, toolSuccess, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// `visual.extension_shot`: a picture of one of an extension's surfaces as
// Studio draws it, for its author and their agent (`builddog-extension
// shot`, `dev watch --shot`). The tool is here, apart from the hidden window
// that draws it (extension-frames/extension-shot.ts), so the tools agents see
// can be listed without Electron.

const DEFAULT_SIZE = { width: 420, height: 640 }

export type ExtensionShotInput = {
  moduleId: string
  point: 'panels' | 'doors' | 'settingsSections'
  id: string
  out: string
  theme: 'light' | 'dark'
  width: number
  height: number
  workspaceId?: string
  settleMs?: number
}

export type ExtensionShotResult = {
  path: string
  width: number
  height: number
  theme: string
  /** The surface said it was ready and its calls were answered before the capture. */
  settled: boolean
  /** Calls still unanswered at the capture: above 0, the picture may show it loading. */
  pendingRequests: number
  /** What it failed with or logged as errors while it was drawn, at its files and lines. */
  errors: string[]
}

const SURFACE_POINTS = new Set(['panels', 'doors', 'settingsSections'])

/** `visual.extension_shot`, served by the desktop shell over `shoot` (extension-frames/extension-shot.ts). */
export function createExtensionShotTool(
  shoot: (input: ExtensionShotInput) => Promise<ExtensionShotResult>,
): McpToolRegistration {
  return {
    name: 'visual.extension_shot',
    // not-copy: a tool's description is read by the agent that calls it, not by a person.
    description:
      'Save a PNG of one of an extension’s frame surfaces (a panel with "ui": "html", a door or a settings ' +
      'section) as BuildDog draws it: its own frame document, with its host calls answered by BuildDog now, in a hidden window of this desktop. ' +
      'Waits for the surface to call `studio.ready()` and its calls to be answered. Read the PNG at `path` to see ' +
      'what you built; `errors` lists what it threw or logged, at its files and lines. A surface panel ' +
      '("ui": "surface") has no frame and is not pictured: check it with `builddog-extension check` and the ' +
      'testing kit’s `openSurface` instead.',
    inputSchema: {
      type: 'object',
      properties: {
        moduleId: { type: 'string', description: 'The extension’s install key, `local.<id>`.' },
        point: { type: 'string', enum: ['panels', 'doors', 'settingsSections'] },
        id: { type: 'string', description: 'The surface’s id in extension.json.' },
        out: { type: 'string', description: 'Where to write the PNG: an absolute path on this machine.' },
        theme: { type: 'string', enum: ['light', 'dark'] },
        width: { type: 'integer', minimum: 200, maximum: 2000 },
        height: { type: 'integer', minimum: 120, maximum: 2000 },
        workspaceId: { type: 'string', description: 'For a panel: the workspace it is opened in.' },
      },
      required: ['moduleId', 'point', 'id', 'out'],
      additionalProperties: false,
    },
    mutates: true,
    handler: async (args, context) => {
      if (isGuestDevice(context))
        return toolError('not_permitted', copy.main.automation.extensionShotTool.aPictureIsWrittenTo)
      const { moduleId, point, id, out } = args
      if (
        typeof moduleId !== 'string' ||
        typeof id !== 'string' ||
        typeof point !== 'string' ||
        !SURFACE_POINTS.has(point)
      )
        return toolError('invalid_arguments', copy.main.automation.extensionShotTool.nameTheExtensionTheSurfaces)
      if (typeof out !== 'string' || !isAbsolute(out) || !out.toLowerCase().endsWith('.png'))
        return toolError('invalid_arguments', copy.main.automation.extensionShotTool.outIsAnAbsolutePath)
      const size = (value: unknown, fallback: number, low: number) =>
        typeof value === 'number' && Number.isInteger(value) ? Math.min(2000, Math.max(low, value)) : fallback
      try {
        const result = await shoot({
          moduleId,
          point: point as 'panels' | 'doors' | 'settingsSections',
          id,
          out,
          theme: args.theme === 'light' ? 'light' : 'dark',
          width: size(args.width, DEFAULT_SIZE.width, 200),
          height: size(args.height, DEFAULT_SIZE.height, 120),
          ...(typeof args.workspaceId === 'string' ? { workspaceId: args.workspaceId } : {}),
        })
        return toolSuccess(result)
      } catch (error) {
        return toolError('shot_failed', errorMessage(error))
      }
    },
  }
}
