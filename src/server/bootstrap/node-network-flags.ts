/**
 * The Node flags that a server on a WSL distribution or an SSH machine runs
 * with, so that it reaches the internet the way curl does on that machine.
 *
 * - `--use-env-proxy` makes `fetch` go through `HTTPS_PROXY` and `HTTP_PROXY`
 *   and skip `NO_PROXY`. Without it, Node ignores those variables, so a
 *   machine behind a company proxy cannot read the extension catalogue.
 * - `--use-system-ca` trusts the certificates in the machine's own store as
 *   well as Node's bundled ones. A network that inspects HTTPS signs every
 *   site with its own certificate, which is in that store but not in Node's.
 *
 * Both are flags rather than environment variables, so the terminals and
 * tools that the server starts do not inherit them.
 */
export const NODE_NETWORK_FLAGS = ['--use-env-proxy', '--use-system-ca'] as const

/** The network flags that this process was started with, to pass on to a server that it starts. */
export function inheritedNetworkFlags(execArgv: readonly string[] = process.execArgv): string[] {
  return execArgv.filter((flag) => (NODE_NETWORK_FLAGS as readonly string[]).includes(flag))
}
