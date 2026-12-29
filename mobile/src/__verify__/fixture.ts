import type { MobileSession } from "../api/types";
import type { DesktopSnapshot } from "../api/desktopReads";
import { VERIFY_ENVIRONMENT } from "./fakeArtifacts";

// The paired desktops and the desktop snapshot for screenshot verification.
// Never shipped: the harness that reads it is only bundled when
// EXPO_PUBLIC_VERIFY_HARNESS is set at build time.

const now = new Date("2026-09-01T21:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

export const verifySession: MobileSession = {
  deviceId: "dev_verify",
  environmentId: VERIFY_ENVIRONMENT,
  desktopName: "MBP-M3",
  baseUrl: "http://dev-macbook-air.tail1234.ts.net:8471",
  deviceToken: "mctn_verify",
  pairedAt: minutesAgo(60 * 24 * 3),
  tailnetScopes: ["workspace:read", "workspace:operate", "conversation:read", "conversation:operate"],
  tailnetTransportVersion: 3,
  status: "online",
  lastSeenAt: minutesAgo(0),
  // How the desktop draws itself, from its identity: New's strip and its list of desktops wear it.
  machineMark: { kind: "laptop", color: "blue" },
};

export const verifySessions: MobileSession[] = [
  verifySession,
  {
    ...verifySession,
    deviceId: "dev_mini",
    environmentId: "env-mac-mini",
    desktopName: "Mac mini",
    status: "offline",
    lastSeenAt: minutesAgo(60 * 24 * 3),
    baseUrl: "http://mac-mini.tail1234.ts.net:8471",
    // It sends no machine mark, so it wears the generic remote mark.
    machineMark: undefined,
  },
];

export const verifySnapshot: DesktopSnapshot = {
  webTargets: [
    { id: "5173", label: "5173 · vite", url: "https://dev-macbook-air.tail1234.ts.net:5173", localPort: 5173, machine: "dev-macbook-air.tail1234.ts.net" },
    { id: "6006", label: "6006 · storybook", url: "https://dev-macbook-air.tail1234.ts.net:6006", localPort: 6006, machine: "dev-macbook-air.tail1234.ts.net" },
  ],
};
