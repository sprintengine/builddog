// Sets the Electron fuses of each packaged app: switches that are compiled
// into the Electron binary and that nothing at run time can change back. It is
// electron-builder's `afterPack` hook (package.json `build.afterPack`), so the
// fuses are flipped before the app is signed and the signature covers them.
//
// electron-builder's own `electronFuses` setting takes one set of fuses for
// every platform, and the asar integrity check below has only been proved on
// macOS, so the fuses are chosen here for each platform instead.
//
// What each fuse is set to, and why:
//
// - RunAsNode stays on. The app runs its own binary as Node
//   (ELECTRON_RUN_AS_NODE) for the extension workers, the stdio bridge that
//   agents reach the app's tools through, the bundled npm that installs agent
//   CLIs, and the hooks of agents on a machine with no Node of its own. Turning
//   it off would need a second Node runtime shipped beside the app.
// - EnableNodeOptionsEnvironmentVariable stays on. The same fuse governs
//   NODE_EXTRA_CA_CERTS, which is how a company network that inspects HTTPS
//   gives Node its own root certificate. The app passes that variable from the
//   person's shell profile to what it starts (LOGIN_SHELL_TRUST_VARIABLES in
//   src/main/login-shell-path.ts), and the bundled npm and the extension
//   workers could not reach anything on such a network without it. Electron
//   already ignores these variables when another program starts the signed
//   binary as Node on macOS.
// - EnableNodeCliInspectArguments is off. Nothing that the app starts passes
//   --inspect, and with it off the app's main process cannot be opened to a
//   debugger from its command line or with SIGUSR1.
// - OnlyLoadAppFromAsar is on. The app's code is only ever loaded from
//   app.asar, never from a folder named app beside it.
// - EnableEmbeddedAsarIntegrityValidation is on for macOS, where a signed and
//   packaged build was started with it and its server, a terminal and an
//   extension worker all ran. electron-builder writes the archive's hash into
//   Info.plist. Linux has no such check, and on Windows it is left off until a
//   packaged Windows build has been started with it.

/** The fuses for the app packaged for one platform, in electron-builder's `electronFuses` shape. */
export function fusesFor(platformName) {
  return {
    runAsNode: true,
    enableNodeOptionsEnvironmentVariable: true,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: platformName === 'darwin',
  }
}

/** electron-builder's afterPack hook. */
export async function afterPack(context) {
  const { packager } = context
  const config = await packager.generateFuseConfig(fusesFor(context.electronPlatformName))
  await packager.addElectronFuses(context, config)
}

export default afterPack
