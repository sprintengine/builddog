import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin, UserConfig } from 'vite'
import type { BuildStamp } from './src/shared/build-stamp'
import { desktopWindowCsp } from './src/shared/app-window-csp'
import { withoutFontFallbacks } from './src/shared/font-fallbacks'
import { readStudioEnv } from './src/shared/studio-env'

// The renderer's Vite config, shared by the desktop build (electron.vite.config.ts)
// and the web client's (vite.web.config.ts), so the two bundles are built from
// one description of the renderer: the same plugins, aliases, minifier and
// pre-bundling. What differs is which documents are built, where they go, and
// `import.meta.env.STUDIO_CLIENT`, which says which `window.api` a document
// installs at boot (phase 9 spec, 3.1).

const BUILD_STAMP_ID = 'virtual:builddog-build-stamp'
const RESOLVED_BUILD_STAMP_ID = `\0${BUILD_STAMP_ID}`

// One stamp per production build, shared by main/preload/renderer — they are
// three rollup runs in one process, and a packaged app whose halves disagreed
// would nag forever. In dev the halves are built at different moments on
// purpose, so each one is stamped when it is actually generated.
let productionBuildStamp: BuildStamp | null = null

function mintBuildStamp(isDevBuild: boolean): BuildStamp {
  let commit: string | null = null
  try {
    commit =
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: process.cwd(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
  } catch {
    // No git, or not a checkout (a source tarball). The stamp says so rather
    // than inventing an identity — main skips the comparison instead of
    // comparing two unknowns and calling them equal.
    commit = null
  }
  return {
    commit,
    source: commit ? 'git' : 'unavailable',
    builtAt: new Date().toISOString(),
    mode: isDevBuild ? 'development' : 'production',
  }
}

// Mints `virtual:builddog-build-stamp`. Rollup re-runs `load` on every
// watch rebuild, so main's stamp follows the bundle it is about to boot; the dev
// server caches its transform instead, so the module is invalidated on any hot
// update and re-minted the next time a document loads it. That makes a window's
// stamp the commit it loaded from, which is what main compares against.
// See src/shared/build-stamp.ts.
export function buildStampPlugin(isDevBuild: boolean): Plugin {
  return {
    name: 'builddog-build-stamp',
    resolveId(id) {
      return id === BUILD_STAMP_ID ? RESOLVED_BUILD_STAMP_ID : null
    },
    load(id) {
      if (id !== RESOLVED_BUILD_STAMP_ID) return null
      const stamp = isDevBuild ? mintBuildStamp(true) : (productionBuildStamp ??= mintBuildStamp(false))
      return `export const buildStamp = ${JSON.stringify(stamp)}\n`
    },
    handleHotUpdate({ server }) {
      const module = server.moduleGraph.getModuleById(RESOLVED_BUILD_STAMP_ID)
      // Invalidate only — deliberately not added to the update set, so a hot
      // update stays a hot update and the page is not reloaded to re-read a
      // diagnostic. The fresh stamp lands with the next document load.
      if (module) server.moduleGraph.invalidateModule(module)
      return undefined
    },
  }
}

// The build's identity in the window's own HTML, for the classic boot scripts
// that run before any module can import the stamp above. The static New chat
// box (public/boot-composer.js) is a capture of markup this build drew, and a
// capture from any other build may name classes this stylesheet lacks, so it is
// only shown under the stamp it was captured under. Production only: the dev
// server injects its stylesheet from script, so no capture could be drawn
// styled before the bundle there anyway.
function buildIdMetaPlugin(): Plugin {
  return {
    name: 'builddog-build-id-meta',
    apply: 'build',
    transformIndexHtml(_html, context) {
      if (!context.filename.endsWith('index.html')) return undefined
      const stamp = (productionBuildStamp ??= mintBuildStamp(false))
      return [
        {
          tag: 'meta',
          attrs: { name: 'builddog-build', content: `${stamp.commit ?? 'nogit'}:${stamp.builtAt}` },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

// The desktop windows' Content-Security-Policy (src/shared/app-window-csp.ts),
// first in every page's <head>. A window loads its page from a `file://` URL,
// which has no response headers to carry a policy, so the page carries it. The
// dev server's pages get the policy with what hot reloading needs added, so a
// violation shows up while a change is being made, not after it ships.
function desktopCspMetaPlugin(): Plugin {
  let dev = false
  return {
    name: 'builddog-desktop-csp',
    configResolved(config) {
      dev = config.command === 'serve'
    },
    transformIndexHtml: {
      // After every other plugin, so that the policy is the first thing in <head>.
      order: 'post',
      handler() {
        return [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: desktopWindowCsp({ dev }),
            },
            injectTo: 'head-prepend',
          },
        ]
      },
    },
  }
}

// Which npm packages a production bundle carries, for the open-source notices
// that the app ships (scripts/third-party-notices.mjs). The bundler's own
// module graph is the only honest answer: a package can be listed in
// package.json and tree-shaken away, or reach the bundle through another
// package without being listed at all. So each desktop build (main, the
// preloads and the renderer) writes the packages of the modules that its
// chunks hold to node_modules/.cache, under the production build's stamp,
// and the notices script reads every record of the newest build. The records
// sit outside `out/`, so they never ship.
export const BUNDLED_PACKAGES_DIR = resolve('node_modules/.cache/builddog/bundled-packages')

const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/iu

/** The package folder (`node_modules/a/node_modules/@b/c`) a module id lives in, relative to the checkout, or null. */
function bundledPackageDir(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/u, '').split('?')[0].replace(/\\/gu, '/')
  const at = path.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const rest = path.slice(at + '/node_modules/'.length).split('/')
  const name = rest[0]?.startsWith('@') ? rest.slice(0, 2).join('/') : rest[0]
  if (!name || name.startsWith('.')) return null
  return relative(resolve('.'), `${path.slice(0, at)}/node_modules/${name}`).replace(/\\/gu, '/')
}

export function bundledPackagesPlugin(target: 'main' | 'preload' | 'renderer'): Plugin {
  // An asset's original file name is relative to the build's root, which for
  // the renderer is src/renderer rather than the checkout.
  let root = resolve('.')
  return {
    name: 'builddog-bundled-packages',
    apply: 'build',
    configResolved(config) {
      root = config.root
    },
    generateBundle(_options, bundle) {
      const packages = new Set<string>()
      const entries: string[] = []
      const fonts: Array<{ file: string; source: string | null }> = []
      for (const output of Object.values(bundle)) {
        if (output.type === 'asset') {
          // A font is an asset rather than a module, and the licence of a
          // font (most are under the SIL Open Font License) is often not its
          // package's, so each one is recorded with the file it came from.
          const origin = output.originalFileNames[0] ? resolve(root, output.originalFileNames[0]) : null
          if (origin) {
            const dir = bundledPackageDir(origin)
            if (dir) packages.add(dir)
          }
          if (FONT_FILE.test(output.fileName)) {
            fonts.push({
              file: output.fileName,
              source: origin ? relative(resolve('.'), origin).replace(/\\/gu, '/') : null,
            })
          }
          continue
        }
        if (output.isEntry) entries.push(output.name)
        for (const id of output.moduleIds) {
          const dir = bundledPackageDir(id)
          if (dir) packages.add(dir)
        }
      }
      // A run with no entry has nothing to record (the preload build makes one).
      if (entries.length === 0) return
      entries.sort()
      const stamp = (productionBuildStamp ??= mintBuildStamp(false))
      mkdirSync(BUNDLED_PACKAGES_DIR, { recursive: true })
      // One file for each rollup run: the preloads are built one entry at a
      // time, so a file for each target alone would keep only the last.
      writeFileSync(
        join(BUNDLED_PACKAGES_DIR, `${target}-${entries.join('+')}.json`),
        `${JSON.stringify(
          {
            build: stamp.builtAt,
            target,
            entries,
            packages: [...packages].sort(),
            fonts: fonts.sort((a, b) => a.file.localeCompare(b.file)),
          },
          null,
          2,
        )}\n`,
      )
    },
  }
}

// Leaves the older copies of the app's fonts out of a build (src/shared/font-fallbacks.ts).
function dropFontFallbacksPlugin(): Plugin {
  return {
    name: 'builddog-drop-font-fallbacks',
    apply: 'build',
    generateBundle(_options, bundle) {
      const dropped = new Set<string>()
      for (const output of Object.values(bundle)) {
        if (output.type !== 'asset' || !output.fileName.endsWith('.css')) continue
        const sheet = withoutFontFallbacks(Buffer.from(output.source).toString('utf8'))
        output.source = sheet.css
        for (const file of sheet.dropped) dropped.add(file)
      }
      for (const fileName of Object.keys(bundle)) {
        if (dropped.has(fileName.slice(fileName.lastIndexOf('/') + 1))) delete bundle[fileName]
      }
    },
  }
}

function rendererDevPort(): number {
  const value = readStudioEnv('BUILDDOG_RENDERER_PORT')?.trim()
  if (!value) return 5173

  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 5173
}

/** Which client a renderer build is for: the Electron window, or a browser tab served by a Studio server. */
export type StudioClient = 'desktop' | 'web'

// The HTML entries. `index` is the app in both. The desktop's `splash` is the
// standalone launch plate, which loads no bundle at all — without naming it
// here the packaged build simply would not emit it, since electron-vite
// otherwise infers the single implicit `src/renderer/index.html`. The web's
// `pair` is the pairing page a browser sees before it holds a session, also
// standalone, and `embed` is the read-only conversation view another page
// frames.
function rendererInputs(client: StudioClient): Record<string, string> {
  return client === 'desktop'
    ? {
        index: resolve('src/renderer/index.html'),
        splash: resolve('src/renderer/splash.html'),
      }
    : {
        index: resolve('src/renderer/index.html'),
        pair: resolve('src/renderer/pair.html'),
        embed: resolve('src/renderer/embed.html'),
      }
}

export function rendererViteConfig(options: { client: StudioClient; devBuild: boolean }): UserConfig {
  return {
    server: {
      port: rendererDevPort(),
      strictPort: readStudioEnv('BUILDDOG_RENDERER_STRICT_PORT') === '1',
    },
    build: {
      // React 19 publishes unminified production builds and leaves minifying to
      // the bundler; React 18's pre-minified files had hidden that this build
      // never minified. `keepNames` keeps `fn.name` and class names intact for
      // anything that reads them at runtime. ASCII only, as main's bundle is,
      // because V8 keeps a whole file at two bytes for each character once the
      // file holds a single character outside Latin-1.
      minify: 'oxc',
      rollupOptions: {
        output: { charset: 'ascii', keepNames: true },
        input: rendererInputs(options.client),
      },
    },
    // The web workers are built by a run of their own, which takes nothing from the options above.
    worker: { rollupOptions: { output: { charset: 'ascii' } } },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
      },
    },
    optimizeDeps: {
      rolldownOptions: {
        // The dep optimizer pre-bundles against Vite's browser matrix, which is
        // well below what Electron runs and makes it down-level a graph this
        // size on every cold start. The renderer has exactly one browser, so
        // the transform buys nothing here.
        transform: { target: 'es2022' },
      },
    },
    define: {
      // Read once, at boot, to choose which `window.api` to install; every
      // other branch asks a client capability instead.
      'import.meta.env.STUDIO_CLIENT': JSON.stringify(options.client),
    },
    plugins: [
      react(),
      tailwindcss(),
      buildStampPlugin(options.devBuild),
      // Ahead of the record of what ships, which reads the bundle after it.
      dropFontFallbacksPlugin(),
      ...(options.client === 'desktop' ? [buildIdMetaPlugin(), desktopCspMetaPlugin()] : []),
      ...(options.client === 'desktop' && !options.devBuild ? [bundledPackagesPlugin('renderer')] : []),
    ],
  }
}
