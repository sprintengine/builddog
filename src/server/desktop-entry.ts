import { COMPILE_CACHE_PRUNE_DELAY_MS, enableServerCompileCache } from '../main/compile-cache'

// The file that the shell forks as the Studio server's utility process
// (`out/main/studio-server.js`). It only turns on the V8 compile cache, in the
// directory that main named in the arguments (main/compile-cache.ts), and then
// loads the server (desktop-main.ts).
//
// The server is loaded with a dynamic import, so that the bundler emits it as
// a chunk of its own. Node compiles a file before any of its code runs, and a
// static import here would put the server in this file or require it before
// the cache is on, so none of it would be cached. The chunk is still required
// at once, in the microtask that follows this script and ahead of any message
// on the parent port.
//
// A cache that cannot be turned on leaves the server compiling from source,
// as it did before. The cache is written out a minute in, when the start has
// compiled what it needs, and again when the process exits.

const compileCache = enableServerCompileCache(process.argv)
if (compileCache) {
  setTimeout(() => compileCache.flush(), COMPILE_CACHE_PRUNE_DELAY_MS).unref()
  process.once('exit', () => compileCache.flush())
}

import('./desktop-main').catch((error: unknown) => {
  // Thrown back out of the promise, so that a broken build ends the process
  // the way an entry that throws does, rather than as an unhandled rejection.
  process.nextTick(() => {
    throw error
  })
})
