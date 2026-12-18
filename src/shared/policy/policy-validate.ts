// Checking a managed policy against its schema (policy-schema.ts).
//
// The check is strict, because a policy that is applied in part is worse than
// one that is refused. A key that the schema does not know is an error rather
// than something to skip, since it may be a key from a newer version that
// would have switched something off. A value of the wrong type is an error,
// and so is a version newer than this build understands. The caller stops the
// app on any of them (`loadMachinePolicy`).

import { copy } from '../copy'
import { MANAGED_POLICY_SCHEMA, MANAGED_POLICY_VERSION, type ManagedPolicy, type PolicyField } from './policy-schema'

/** One thing that is wrong with a policy: where it is, and what is wrong there. */
export type PolicyIssue = { path: string; message: string }

export type PolicyValidation =
  | { ok: true; policy: ManagedPolicy }
  | {
      ok: false
      issues: PolicyIssue[]
      /** The policy names a version newer than this build understands. */
      newerVersion?: number
    }

const words = copy.shared.policy.validate

// An environment variable's name, as every platform accepts one.
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
// An agent CLI's id, as resources/plugins names them.
const RECORD_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname.length > 0 && !url.username && !url.password
  } catch {
    return false
  }
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key
}

function check(field: PolicyField, value: unknown, path: string, issues: PolicyIssue[]): void {
  switch (field.kind) {
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) issues.push({ path, message: words.expectedInteger })
      return
    case 'boolean':
      if (typeof value !== 'boolean') issues.push({ path, message: words.expectedBoolean })
      return
    case 'string':
      if (typeof value !== 'string' || value.trim() === '') {
        issues.push({ path, message: words.expectedText })
        return
      }
      if (field.format === 'https-url' && !isHttpsUrl(value)) issues.push({ path, message: words.expectedHttpsUrl })
      return
    case 'enum':
      if (typeof value !== 'string' || !field.values.includes(value))
        issues.push({ path, message: words.expectedOneOf(field.values) })
      return
    case 'list':
      if (!Array.isArray(value)) {
        issues.push({ path, message: words.expectedList })
        return
      }
      value.forEach((entry, index) => {
        if (typeof entry !== 'string' || entry.trim() === '')
          issues.push({ path: `${path}[${index}]`, message: words.expectedText })
      })
      return
    case 'map':
      if (!isPlainObject(value)) {
        issues.push({ path, message: words.expectedMap })
        return
      }
      for (const [name, entry] of Object.entries(value)) {
        if (!ENV_NAME.test(name)) issues.push({ path: join(path, name), message: words.badVariableName })
        else if (typeof entry !== 'string') issues.push({ path: join(path, name), message: words.expectedText })
      }
      return
    case 'record':
      if (!isPlainObject(value)) {
        issues.push({ path, message: words.expectedMap })
        return
      }
      for (const [key, entry] of Object.entries(value)) {
        if (!RECORD_KEY.test(key)) issues.push({ path: join(path, key), message: words.badRecordKey })
        else check(field.of, entry, join(path, key), issues)
      }
      return
    case 'object': {
      if (!isPlainObject(value)) {
        issues.push({ path, message: words.expectedObject })
        return
      }
      for (const key of field.required ?? []) {
        if (value[key] === undefined) issues.push({ path: join(path, key), message: words.required })
      }
      for (const [key, entry] of Object.entries(value)) {
        const child = field.fields[key]
        if (!child) {
          issues.push({ path: join(path, key), message: words.unknownKey })
          continue
        }
        check(child, entry, join(path, key), issues)
      }
    }
  }
}

/**
 * Check a policy document, already parsed from JSON or read from managed
 * preferences or the registry. A key with the value `undefined` counts as
 * absent. A newer version is reported before anything else, since the rest of
 * the document is then in a format that this build cannot judge.
 */
export function validateManagedPolicy(document: unknown): PolicyValidation {
  if (!isPlainObject(document)) return { ok: false, issues: [{ path: '', message: words.expectedObject }] }
  const version = document['version']
  if (typeof version === 'number' && Number.isInteger(version) && version > MANAGED_POLICY_VERSION) {
    return {
      ok: false,
      newerVersion: version,
      issues: [{ path: 'version', message: words.newerVersion(version, MANAGED_POLICY_VERSION) }],
    }
  }
  const issues: PolicyIssue[] = []
  check(MANAGED_POLICY_SCHEMA, document, '', issues)
  if (issues.length === 0 && version !== MANAGED_POLICY_VERSION)
    issues.push({ path: 'version', message: words.unsupportedVersion(MANAGED_POLICY_VERSION) })
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, policy: document as ManagedPolicy }
}

/** A policy's problems as lines that a person reads, one per issue. */
export function describePolicyIssues(issues: readonly PolicyIssue[]): string[] {
  return issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
}

/**
 * A policy written out with its keys in a fixed order, so that two sources
 * that hold the same policy give the same fingerprint.
 */
export function canonicalPolicyJson(policy: ManagedPolicy): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort)
    if (!isPlainObject(value)) return value
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, sort(value[key])]),
    )
  }
  return JSON.stringify(sort(policy))
}
