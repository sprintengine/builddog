import type {
  ConversationProviderAdapterKind,
  ConversationProviderManifest,
  ConversationProviderType,
  PluginManifest,
  PluginManifestValidationIssue,
  PluginManifestValidationResult,
} from '../shared/plugin-manifest'
import { validateCliPluginManifest } from '../shared/cli-plugin-manifest'
import { isRecord } from '../shared/records'
import { copy } from '../shared/copy'

const VARIABLE_TYPES = ['string', 'enum', 'boolean', 'number'] as const
const PROVIDER_TYPES: ConversationProviderType[] = ['model-provider', 'agent-harness']
const PROVIDER_ADAPTER_KINDS: ConversationProviderAdapterKind[] = ['declarative', 'trusted-executable']
const PROVIDER_AUTH_TYPES = ['api-key'] as const
const CLI_ONLY_FIELDS = [
  'binary',
  'permissionPresets',
  'launch',
  'resume',
  'promptInjection',
  'contextInjection',
  'completion',
  'mcpConfig',
  'capabilities',
  'modelSelection',
  'skillIntegration',
] as const

export function validateManifestStructure(value: unknown): PluginManifestValidationResult {
  const issues: PluginManifestValidationIssue[] = []
  if (!isRecord(value)) {
    return { ok: false, issues: [{ path: '', message: copy.main.pluginManifestValidate.manifestMustBeAnObject }] }
  }

  if (value.kind === 'provider') {
    return validateProviderManifestStructure(value, issues)
  }

  // CLI manifest validation lives in shared/cli-plugin-manifest.ts, the one
  // implementation the bundled CLIs are checked against. Provider manifests
  // (above) have their own structure check.
  const cli = validateCliPluginManifest(value)
  if (!cli.ok) return { ok: false, issues: cli.issues }
  return { ok: true, manifest: value as unknown as PluginManifest }
}

function validateProviderManifestStructure(
  value: Record<string, unknown>,
  issues: PluginManifestValidationIssue[],
): PluginManifestValidationResult {
  requireString(value, 'id', issues, /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/)
  requireString(value, 'displayName', issues)
  requireNumber(value, 'version', issues)

  if ('publisher' in value) requireString(value, 'publisher', issues)

  if (
    typeof value.providerType !== 'string' ||
    !PROVIDER_TYPES.includes(value.providerType as ConversationProviderType)
  ) {
    issues.push({
      path: 'providerType',
      message: copy.main.pluginManifestValidate.providerTypeMustBeOneOf(PROVIDER_TYPES.join(', ')),
    })
  }

  validateProviderModels(value.models, issues)
  if ('auth' in value && value.auth !== undefined) {
    validateProviderAuth(value.auth, issues)
  }
  if ('adapter' in value && value.adapter !== undefined) {
    validateProviderAdapter(value.adapter, issues)
  }
  if ('openaiCompatible' in value && value.openaiCompatible !== undefined) {
    validateOpenAiCompatible(value.openaiCompatible, issues)
  }
  if ('signature' in value && value.signature !== undefined) {
    validateSignature(value.signature, issues)
  }
  if ('variables' in value && value.variables !== undefined) {
    validateVariables(value.variables, issues)
  }

  for (const field of CLI_ONLY_FIELDS) {
    if (field in value) {
      issues.push({
        path: field,
        message: copy.main.pluginManifestValidate.isOnlyValidOnCLI(field),
      })
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }

  return { ok: true, manifest: value as unknown as ConversationProviderManifest }
}

function validateProviderAdapter(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'adapter', message: copy.main.pluginManifestValidate.adapterMustBeAnObject })
    return
  }
  if (
    typeof value.kind !== 'string' ||
    !PROVIDER_ADAPTER_KINDS.includes(value.kind as ConversationProviderAdapterKind)
  ) {
    issues.push({
      path: 'adapter.kind',
      message: copy.main.pluginManifestValidate.adapterKindMustBeOne(PROVIDER_ADAPTER_KINDS.join(', ')),
    })
    return
  }
  if (value.kind === 'trusted-executable') {
    if (!isSafeRelativePath(value.entry)) {
      issues.push({
        path: 'adapter.entry',
        message: copy.main.pluginManifestValidate.adapterEntryMustBeA,
      })
    }
    if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256)) {
      issues.push({
        path: 'adapter.sha256',
        message: copy.main.pluginManifestValidate.adapterSha256MustBeA,
      })
    }
    return
  }
  if ('entry' in value && value.entry !== undefined) {
    issues.push({ path: 'adapter.entry', message: copy.main.pluginManifestValidate.adapterEntryIsOnlyValid })
  }
}

function validateOpenAiCompatible(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'openaiCompatible', message: copy.main.pluginManifestValidate.openaiCompatibleMustBeAnObject })
    return
  }
  if (typeof value.baseUrl !== 'string' || !value.baseUrl.trim()) {
    issues.push({
      path: 'openaiCompatible.baseUrl',
      message: copy.main.pluginManifestValidate.openaiCompatibleBaseUrlIsRequired,
    })
  } else {
    try {
      const url = new URL(value.baseUrl)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        issues.push({
          path: 'openaiCompatible.baseUrl',
          message: copy.main.pluginManifestValidate.openaiCompatibleBaseUrlMustUseHttp,
        })
      }
    } catch {
      issues.push({
        path: 'openaiCompatible.baseUrl',
        message: copy.main.pluginManifestValidate.openaiCompatibleBaseUrlMustBeA,
      })
    }
  }
  if ('chatCompletionsPath' in value && value.chatCompletionsPath !== undefined) {
    if (
      typeof value.chatCompletionsPath !== 'string' ||
      !value.chatCompletionsPath.startsWith('/') ||
      value.chatCompletionsPath.includes('..')
    ) {
      issues.push({
        path: 'openaiCompatible.chatCompletionsPath',
        message: copy.main.pluginManifestValidate.openaiCompatibleChatCompletionsPath,
      })
    }
  }
  if ('modelsPath' in value && value.modelsPath !== undefined) {
    if (typeof value.modelsPath !== 'string' || !value.modelsPath.startsWith('/') || value.modelsPath.includes('..')) {
      issues.push({
        path: 'openaiCompatible.modelsPath',
        message: copy.main.pluginManifestValidate.openaiCompatibleModelsPathMustBeAn,
      })
    }
  }
}

function validateSignature(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'signature', message: copy.main.pluginManifestValidate.signatureMustBeAnObject })
    return
  }
  if (value.algorithm !== 'ed25519') {
    issues.push({
      path: 'signature.algorithm',
      message: copy.main.pluginManifestValidate.signatureAlgorithmMustBeEd25519,
    })
  }
  if (!isBase64(value.publicKey)) {
    issues.push({
      path: 'signature.publicKey',
      message: copy.main.pluginManifestValidate.signaturePublicKeyMustBeBase64,
    })
  }
  if (!isBase64(value.signature)) {
    issues.push({
      path: 'signature.signature',
      message: copy.main.pluginManifestValidate.signatureSignatureMustBeBase64,
    })
  }
}

function validateProviderModels(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!Array.isArray(value)) {
    issues.push({ path: 'models', message: copy.main.pluginManifestValidate.modelsMustBeAnArray })
    return
  }
  if (value.length === 0) {
    issues.push({ path: 'models', message: copy.main.pluginManifestValidate.modelsMustContainAtLeast })
    return
  }
  for (const [index, model] of value.entries()) {
    const path = `models[${index}]`
    if (!isRecord(model)) {
      issues.push({ path, message: copy.main.pluginManifestValidate.providerModelMustBeAn })
      continue
    }
    requireString(model, 'id', issues, undefined, path)
    if ('displayName' in model && model.displayName !== undefined) {
      requireString(model, 'displayName', issues, undefined, path)
    }
  }
}

function validateProviderAuth(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'auth', message: copy.main.pluginManifestValidate.authMustBeAnObject })
    return
  }
  if (typeof value.type !== 'string' || !(PROVIDER_AUTH_TYPES as readonly string[]).includes(value.type)) {
    issues.push({
      path: 'auth.type',
      message: copy.main.pluginManifestValidate.authTypeMustBeOne(PROVIDER_AUTH_TYPES.join(', ')),
    })
  }
  requireString(value, 'label', issues, undefined, 'auth')
  if ('env' in value && value.env !== undefined) {
    requireString(value, 'env', issues, undefined, 'auth')
  }
}

function validateVariables(value: unknown, issues: PluginManifestValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'variables', message: copy.main.pluginManifestValidate.variablesMustBeAnObject })
    return
  }
  for (const [name, decl] of Object.entries(value)) {
    const path = `variables.${name}`
    if (!isRecord(decl)) {
      issues.push({ path, message: copy.main.pluginManifestValidate.variableDeclarationMustBeAn })
      continue
    }
    if (typeof decl.type !== 'string' || !(VARIABLE_TYPES as readonly string[]).includes(decl.type)) {
      issues.push({
        path: `${path}.type`,
        message: copy.main.pluginManifestValidate.typeMustBeOneOf(VARIABLE_TYPES.join(', ')),
      })
    }
    if (typeof decl.label !== 'string') {
      issues.push({ path: `${path}.label`, message: copy.main.pluginManifestValidate.labelMustBeAString })
    }
    if (decl.type === 'enum') {
      if (!Array.isArray(decl.options) || decl.options.length === 0) {
        issues.push({
          path: `${path}.options`,
          message: copy.main.pluginManifestValidate.enumVariablesRequireANon,
        })
      } else {
        for (const [index, option] of decl.options.entries()) {
          if (typeof option !== 'string') {
            issues.push({
              path: `${path}.options[${index}]`,
              message: copy.main.pluginManifestValidate.enumOptionsMustBeStrings,
            })
          }
        }
      }
    }
  }
}

function requireString(
  value: Record<string, unknown>,
  key: string,
  issues: PluginManifestValidationIssue[],
  pattern?: RegExp,
  rootPath?: string,
): void {
  const path = rootPath ? `${rootPath}.${key}` : key
  const v = value[key]
  if (typeof v !== 'string' || v.length === 0) {
    issues.push({ path, message: copy.main.pluginManifestValidate.isRequiredAndMustBe(path) })
    return
  }
  if (pattern && !pattern.test(v)) {
    issues.push({ path, message: copy.main.pluginManifestValidate.doesNotMatchTheRequired(path, pattern) })
  }
}

function requireNumber(value: Record<string, unknown>, key: string, issues: PluginManifestValidationIssue[]): void {
  const v = value[key]
  if (typeof v !== 'number') {
    issues.push({ path: key, message: copy.main.pluginManifestValidate.isRequiredAndMustBe2(key) })
  }
}

function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) return false
  const segments = value.split('/')
  return !segments.some((segment) => segment === '..' || segment === '.' || segment.length === 0)
}

function isBase64(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)
}
