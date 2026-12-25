// Packs packages of this repository and installs the tarballs in a scratch
// project, the way a third party gets them: no registry and no network.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..', '..')
const compiler = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc')
const env = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}` }

function run(command, args, cwd) {
  try {
    return execFileSync(command, args, { cwd, env, stdio: 'pipe' }).toString('utf8')
  } catch (error) {
    // What the command said, as text: a compiler's errors are the point.
    throw new Error(
      `${command} ${args.join(' ')}\n${error.stdout?.toString('utf8') ?? ''}${error.stderr?.toString('utf8') ?? ''}`,
      { cause: error },
    )
  }
}

/** Runs `check` with a scratch project that holds `packages`, then removes the project. */
export async function withPackedPackages(prefix, packages, check, installArgs = []) {
  const fixture = mkdtempSync(join(tmpdir(), prefix))
  try {
    const tarballs = packages.map((name) => {
      const packageDir = join(root, 'packages', name)
      run(process.execPath, ['build.mjs'], packageDir)
      const packed = run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', fixture], packageDir)
      return join(fixture, JSON.parse(packed)[0].filename)
    })
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({ private: true }))
    const quiet = ['--ignore-scripts', '--no-save', '--no-package-lock', '--no-audit', '--no-fund']
    run('npm', ['install', ...quiet, ...tarballs, ...installArgs], fixture)

    await check({
      fixture,
      /** Both module systems' view of an installed package's entry, by name. */
      async load(name, entry = '.') {
        const installed = join(fixture, 'node_modules', '@builddog', name)
        const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
        const esm = await import(pathToFileURL(join(installed, manifest.exports[entry].import.default)).href)
        const fixtureRequire = createRequire(join(fixture, 'package.json'))
        return [esm, fixtureRequire(entry === '.' ? `@builddog/${name}` : `@builddog/${name}/${entry.slice(2)}`)]
      },
      /** Compiles `consumer` in both module systems against the installed declarations. */
      typecheck(consumer, { compilerOptions, include = [] }) {
        const files = ['consumer.cts', 'consumer.mts']
        for (const file of files) writeFileSync(join(fixture, file), consumer)
        const node16 = { target: 'ES2022', module: 'Node16', moduleResolution: 'Node16', strict: true, noEmit: true }
        const config = { compilerOptions: { ...node16, ...compilerOptions }, include: [...files, ...include] }
        writeFileSync(join(fixture, 'tsconfig.json'), JSON.stringify(config))
        run(process.execPath, [compiler, '-p', join(fixture, 'tsconfig.json')], fixture)
      },
    })
  } finally {
    // Only the directory created above is removed, never a caller-owned path.
    rmSync(fixture, { recursive: true, force: true })
  }
}
