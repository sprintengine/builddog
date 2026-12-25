import { getGitHubService, getSecretsService } from '../../../packages/extension-sdk/src/brokers'
import { getConversationService } from '../../../packages/extension-sdk/src/conversation'
import type { MainHost } from '../../../packages/extension-sdk/src/index'

// What an extension holds: the SDK's own service over a moduleId-first
// registry, so a test calls the registry the way an extension's code does.
const hostOf = (moduleId: string, registry: unknown): MainHost =>
  ({ moduleId, requireService: () => registry }) as unknown as MainHost

export const conversationsOf = (registry: unknown, moduleId: string) =>
  getConversationService(hostOf(moduleId, registry))
export const secretsOf = (registry: unknown, moduleId: string) => getSecretsService(hostOf(moduleId, registry))
export const gitHubOf = (registry: unknown, moduleId: string) => getGitHubService(hostOf(moduleId, registry))
