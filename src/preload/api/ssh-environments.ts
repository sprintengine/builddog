import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { SSH_ENV_CHANNELS } from '../../shared/ssh-environments'
import { subscribe } from './subscribe'

// SSH machines (phase 8): main holds their sessions and asks their questions.
export const sshEnvironmentsApi = {
  sshEnvironmentsList: () => ipc.invoke(SSH_ENV_CHANNELS.list),
  sshEnvironmentResolve: (destination) => ipc.invoke(SSH_ENV_CHANNELS.resolve, { destination }),
  sshEnvironmentSuggestions: () => ipc.invoke(SSH_ENV_CHANNELS.suggestions),
  sshEnvironmentAdd: (input) => ipc.invoke(SSH_ENV_CHANNELS.add, input),
  sshEnvironmentUpdate: (id, patch) => ipc.invoke(SSH_ENV_CHANNELS.update, { id, patch }),
  sshEnvironmentConnect: (id) => ipc.invoke(SSH_ENV_CHANNELS.connect, { id }),
  sshEnvironmentDisconnect: (id) => ipc.invoke(SSH_ENV_CHANNELS.disconnect, { id }),
  sshEnvironmentStopServer: (id) => ipc.invoke(SSH_ENV_CHANNELS.stopServer, { id }),
  sshEnvironmentUpgradeServer: (id) => ipc.invoke(SSH_ENV_CHANNELS.upgradeServer, { id }),
  sshEnvironmentForget: (id, options) => ipc.invoke(SSH_ENV_CHANNELS.forget, { id, ...options }),
  sshEnvironmentOpenLearned: (place) => ipc.invoke(SSH_ENV_CHANNELS.openLearned, place),
  sshEnvironmentDiagnostics: (id) => ipc.invoke(SSH_ENV_CHANNELS.diagnostics, { id }),
  sshSignIn: (id, providerId) => ipc.invoke(SSH_ENV_CHANNELS.signIn, { id, providerId }),
  containerDockerStatus: (host) => ipc.invoke(SSH_ENV_CHANNELS.dockerStatus, { host }),
  containerStartDocker: (host) => ipc.invoke(SSH_ENV_CHANNELS.startDocker, { host }),
  containerInstallDocker: (host) => ipc.invoke(SSH_ENV_CHANNELS.installDocker, { host }),
  containerRepoCache: (host) => ipc.invoke(SSH_ENV_CHANNELS.repoCache, { host }),
  containerClearRepoCache: (host) => ipc.invoke(SSH_ENV_CHANNELS.clearRepoCache, { host }),
  containerGitHubSignedIn: (host) => ipc.invoke(SSH_ENV_CHANNELS.gitHubSignedIn, { host }),
  containerSignInGitHub: (host) => ipc.invoke(SSH_ENV_CHANNELS.signInGitHub, { host }),
  containerUnpushed: (id) => ipc.invoke(SSH_ENV_CHANNELS.containerUnpushed, { id }),
  containerStart: (id) => ipc.invoke(SSH_ENV_CHANNELS.containerStart, { id }),
  containerInUse: (id) => ipc.invoke(SSH_ENV_CHANNELS.containerInUse, { id }),
  containerInstallAgent: (id, cli) => ipc.invoke(SSH_ENV_CHANNELS.containerInstallAgent, { id, cli }),
  onSshEnvironmentsChanged: (cb) => subscribe(SSH_ENV_CHANNELS.changed, () => cb()),
  onSshPrompt: (cb) => subscribe(SSH_ENV_CHANNELS.prompt, cb),
  onSshPromptClosed: (cb) => subscribe(SSH_ENV_CHANNELS.promptClosed, ({ id }) => cb(id)),
  sshPromptAnswer: (id, answer) => ipc.send(SSH_ENV_CHANNELS.answer, { id, answer }),
} satisfies Partial<ElectronApi>
