import { describe, expect, test } from 'vitest'
import { cliSpawnTarget, launcherProgram, terminateCliChild } from './cli-child-process'

const shim = 'C:\\Users\\dev\\AppData\\Roaming\\npm\\codex.cmd'

// Given rather than inherited: on Windows the test's own process has one.
const ComSpec = 'C:\\Windows\\System32\\cmd.exe'
const unreadable = { exists: () => false, readText: () => null }

test('a batch file that is no launcher runs through the command processor with every argument quoted', () => {
  expect(
    cliSpawnTarget('C:\\Program Files\\agent\\agent.BAT', ['acp', 'two words', 'C:\\dir\\'], {
      platform: 'win32',
      env: { ComSpec },
      ...unreadable,
    }),
  ).toEqual({
    file: ComSpec,
    args: ['/d', '/s', '/c', '""C:\\Program Files\\agent\\agent.BAT" "acp" "two words" "C:\\dir\\\\""'],
    windowsVerbatimArguments: true,
  })
})

test('an argument with a quote or a percent sign is escaped for the command processor, and a line break is refused', () => {
  const line = (arg: string) =>
    cliSpawnTarget('C:\\agent.cmd', [arg], { platform: 'win32', env: { ComSpec }, ...unreadable }).args[3]
  // Escaped twice, for the command line and for the batch file's own `%*`.
  expect(line('%PATH%')).toBe('""C:\\agent.cmd" ^^^"^^^%PATH^^^%^^^""')
  expect(line('a"&b')).toBe('""C:\\agent.cmd" ^^^"a\\^^^"^^^&b^^^""')
  expect(() => line('one\ntwo')).toThrow('Cannot start')
})

const NPM_SHIM = (line: string, prog = 'node') =>
  [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    '',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ') ELSE (',
    `  SET "_prog=${prog}"`,
    '  SET PATHEXT=%PATHEXT:;.JS;=;%',
    ')',
    '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ${line}`,
    '',
  ].join('\r\n')

test('an npm launcher runs what it names directly, never through a shell, in a UNC folder too', () => {
  const cwd = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
  const npm = 'C:\\Users\\dev\\AppData\\Roaming\\npm'
  const script = `${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`
  const files: Record<string, string> = {
    [shim]: NPM_SHIM('"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'),
  }
  const nodeOnPath = 'C:\\Program Files\\nodejs\\node.exe'
  const present = new Set([script, nodeOnPath])
  const deps = {
    platform: 'win32' as const,
    env: { PATH: 'C:\\Program Files\\nodejs;.' },
    cwd,
    exists: (path: string) => present.has(path),
    readText: (path: string) => files[path] ?? null,
  }
  // Every argument is handed over as it is: Node quotes it for the CLI's own
  // parser, and no command processor or PowerShell reads it on the way.
  expect(cliSpawnTarget(shim, ['app-server', '-c', 'model="o3"', ''], deps)).toEqual({
    file: nodeOnPath,
    args: [script, 'app-server', '-c', 'model="o3"', ''],
  })
  expect(cliSpawnTarget(shim, ['app-server'], { ...deps, cwd: 'C:\\Users\\dev\\repo' })).toEqual({
    file: nodeOnPath,
    args: [script, 'app-server'],
  })
  // Node is named by its full path from PATH, never by a bare name the
  // workspace folder could answer: with none on PATH the shim is refused.
  present.delete(nodeOnPath)
  present.add(`${cwd}\\node.exe`)
  expect(() => cliSpawnTarget(shim, ['app-server'], deps)).toThrow("Windows can't start one in")
  present.add(nodeOnPath)
  present.add(`${npm}\\node.exe`)
  expect(cliSpawnTarget(shim, ['app-server'], deps).file).toBe(`${npm}\\node.exe`)

  // npm 6 wrote the program into the line itself.
  files[shim] = [
    '@IF EXIST "%~dp0\\node.exe" (',
    '  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
    ') ELSE (',
    '  @SETLOCAL',
    '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
    '  node  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
    ')',
  ].join('\r\n')
  expect(cliSpawnTarget(shim, ['app-server'], deps).args).toEqual([script, 'app-server'])

  // A package whose bin is an executable gets a shim with no program.
  const exe = `${npm}\\node_modules\\agent\\bin\\agent.exe`
  files[`${npm}\\agent.cmd`] = [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    '"%dp0%\\node_modules\\agent\\bin\\agent.exe"   %*',
    '',
  ].join('\r\n')
  present.add(exe)
  expect(cliSpawnTarget(`${npm}\\agent.cmd`, ['acp'], deps)).toEqual({ file: exe, args: ['acp'] })

  // Anything else is refused with the way out, rather than run in C:\Windows:
  // a hand-written batch file, a shim whose script is gone, one that runs
  // another program, or one that sets variables its program needs.
  files['C:\\tools\\agent.bat'] = '@echo off\r\nnode "%~dp0agent.js" %*\r\n'
  expect(() => cliSpawnTarget('C:\\tools\\agent.bat', ['acp'], deps)).toThrow("Windows can't start one in")
  present.delete(script)
  files[shim] = NPM_SHIM('"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*')
  expect(() => cliSpawnTarget(shim, ['app-server'], deps)).toThrow("Windows can't start one in")
  present.add(script)
  files[shim] = NPM_SHIM('"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*', 'sh')
  expect(() => cliSpawnTarget(shim, ['app-server'], deps)).toThrow("Windows can't start one in")
  files[shim] =
    `@SET "NODE_PATH=%~dp0\\lib"\r\n${NPM_SHIM('"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*')}`
  expect(() => cliSpawnTarget(shim, ['app-server'], deps)).toThrow("Windows can't start one in")

  // On a drive the command processor can run what is refused above, and an
  // executable is spawned directly wherever it runs.
  expect(cliSpawnTarget(shim, ['app-server'], { ...deps, env: { ComSpec }, cwd: 'C:\\Users\\dev\\repo' }).file).toBe(
    ComSpec,
  )
  expect(cliSpawnTarget('C:\\tools\\grok.exe', ['stdio'], { platform: 'win32', cwd }).file).toBe('C:\\tools\\grok.exe')
})

test('a PowerShell shim runs through PowerShell and executables are spawned directly', () => {
  expect(
    cliSpawnTarget('C:\\Users\\dev\\AppData\\Roaming\\npm\\opencode.ps1', ['acp'], {
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      cwd: 'C:\\Users\\dev\\repo',
    }),
  ).toEqual({
    // By its full path: a bare name is looked for in the workspace first.
    file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\Users\\dev\\AppData\\Roaming\\npm\\opencode.ps1',
      'acp',
    ],
  })
  expect(cliSpawnTarget('C:\\tools\\grok.exe', ['stdio'], { platform: 'win32' })).toEqual({
    file: 'C:\\tools\\grok.exe',
    args: ['stdio'],
  })
  expect(cliSpawnTarget('/Users/dev/bin/codex.cmd', ['app-server'], { platform: 'darwin' })).toEqual({
    file: '/Users/dev/bin/codex.cmd',
    args: ['app-server'],
  })
})

test('stopping a CLI child ends its whole tree on Windows and escalates elsewhere', () => {
  const signals: unknown[] = []
  const child = { pid: 4242, exitCode: null, kill: (signal?: unknown) => signals.push(signal) > 0 }
  const killed: number[] = []
  terminateCliChild(child, { platform: 'win32', runTaskkill: (pid) => killed.push(pid) })
  expect(killed).toEqual([4242])
  expect(signals).toEqual([])
  terminateCliChild(child, { platform: 'darwin' })
  expect(signals).toEqual(['SIGTERM'])
  terminateCliChild({ ...child, exitCode: 0 }, { platform: 'win32', runTaskkill: (pid) => killed.push(pid) })
  expect(killed).toEqual([4242])
})

describe('the program a launcher runs', () => {
  const program = (launcher: string, text: string, present: string[]) =>
    launcherProgram(
      launcher,
      (path) => present.includes(path),
      () => text,
      () => 'C:\\Program Files\\nodejs\\node.exe',
    )
  const pnpm = 'C:\\Users\\dev\\AppData\\Local\\pnpm'
  const NODE_PATH = [
    '@SETLOCAL',
    '@IF NOT DEFINED NODE_PATH (',
    `  @SET "NODE_PATH=${pnpm}\\store\\v11\\links\\node_modules"`,
    ') ELSE (',
    `  @SET "NODE_PATH=${pnpm}\\store\\v11\\links\\node_modules;%NODE_PATH%"`,
    ')',
  ]

  test('pnpm names an executable under its hashed folder', () => {
    const exe = `${pnpm}\\global\\v11\\a629ed\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`
    const text = [
      ...NODE_PATH,
      '@"%~dp0\\..\\global\\v11\\a629ed\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"  %*',
      '',
    ].join('\r\n')
    expect(program(`${pnpm}\\bin\\claude.cmd`, text, [exe])).toEqual({ file: exe, args: [] })
    expect(program(`${pnpm}\\bin\\claude.cmd`, text, []), 'a target that is gone').toBeNull()
  })

  test('a script that pnpm gives a NODE_PATH is left to the command processor, which sets it', () => {
    const script = `${pnpm}\\global\\v11\\a629ed\\node_modules\\@openai\\codex\\bin\\codex.js`
    const text = [
      ...NODE_PATH,
      '@IF EXIST "%~dp0\\node.exe" (',
      '  "%~dp0\\node.exe"  "%~dp0\\..\\global\\v11\\a629ed\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
      ')',
    ].join('\r\n')
    expect(program(`${pnpm}\\bin\\codex.cmd`, text, [script])).toBeNull()
  })

  test('a launcher may give the executable by its full path', () => {
    const exe = 'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Agent\\agent.exe'
    const launcher = 'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WinGet\\Links\\agent.cmd'
    expect(program(launcher, `@echo off\r\n"${exe}" %*\r\n`, [exe])).toEqual({ file: exe, args: [] })
  })

  test('a batch file that does more than run an executable is not read as one', () => {
    const exe = 'C:\\tools\\agent.exe'
    expect(program('C:\\tools\\a.cmd', '@"%~dp0\\agent.exe" --profile work %*\r\n', [exe])).toBeNull()
    expect(program('C:\\tools\\a.cmd', '@SET "AGENT_HOME=C:\\x"\r\n@"%~dp0\\agent.exe" %*\r\n', [exe])).toBeNull()
  })
})
