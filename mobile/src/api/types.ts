/**
 * One paired desktop, as this phone holds it: a tailnet pairing with the
 * desktop's Studio gateway. There is no other kind — the phone reaches a
 * desktop over the tailnet and nowhere else.
 */
export interface MobileSession {
  deviceId: string;
  desktopName: string;
  /**
   * A name the person gave the desktop on this phone that has not reached the
   * desktop yet. While it is held, the name the desktop sends does not replace
   * it, and it is sent again each time the desktop is read.
   */
  pendingDesktopName?: string;
  /**
   * The desktop gateway's base URL on the tailnet (`http://<tailnet-host>:<port>`).
   * Client base URL, settings display, and the storage dedupe key.
   */
  baseUrl: string;
  /**
   * The `mctn_` device token the gateway issued at pairing. It does not expire:
   * revocation on the desktop is the lifecycle, and it surfaces as a 401 on the
   * next call.
   */
  deviceToken: string;
  pairedAt: string;
  /**
   * The gateway's scope grant (`workspace:read`, `conversation:operate`, …), frozen
   * at pair time. Widening it means pairing again.
   */
  tailnetScopes: string[];
  /**
   * What the desktop's gateway said it speaks: its
   * `transportVersion`, and the additive `capabilities` it named. Read at pair
   * time and again on foreground. Absent on pairings made before either side
   * declared anything — those read as "unknown", never as "old".
   */
  tailnetTransportVersion?: number;
  /**
   * How the desktop draws itself as a machine — its kind and colour, the
   * person's override applied — from the `machine` its identity answers with.
   * Re-read on foreground with the declaration. Absent from a Studio that does
   * not send one, and then the desktop wears the generic remote mark.
   */
  machineMark?: DesktopMachineMark;
  /**
   * The desktop's Studio environment id, from its identity: the same on every
   * pairing with it and across a rename, and what a chat link names it by.
   * Re-read on foreground. Absent until a Studio that says one has answered.
   */
  environmentId?: string;
  /**
   * Set only on the session that a chat in one of the desktop's chat
   * containers is opened with (`chatSessionOf`), and never stored: the
   * environment id of the server in that container, which the desktop
   * carries the phone's socket to.
   */
  container?: string;
  /**
   * Set only on the session that a chat on one of the desktop's WSL
   * distributions, SSH machines or containers made by hand is opened with
   * (`chatSessionOf`), and never stored: the environment id of the server
   * there, which the desktop carries the phone's socket to.
   */
  machine?: string;
  /**
   * Set on a pairing that another of the owner's desktops introduced this
   * phone to (`places.introduce`): that desktop's environment id. Such a
   * pairing may not introduce the phone further, so the phone does not ask
   * through it.
   */
  introducedBy?: string;
  status?: DesktopSessionStatus;
  lastSeenAt?: string;
  revokedAt?: string;
}

/** The paired desktop's machine mark, as its identity sends it. */
export interface DesktopMachineMark {
  kind: string;
  color: string;
}

export type DesktopSessionStatus = "online" | "offline" | "stale" | "revoked";

/**
 * What a call to the desktop can fail with, in the phone's words: a request
 * the desktop could not read, a method it does not serve, and what the
 * transport said (no credential, a grant that does not reach it, a pairing
 * the desktop ended, no desktop to reach).
 */
export type ApiErrorCode =
  | "invalid_payload"
  | "command_not_supported"
  | "unauthenticated"
  | "unauthorized"
  | "device_revoked"
  | "desktop_unavailable";

export interface ApiResult<TData> {
  ok: boolean;
  data?: TData;
  errorCode?: ApiErrorCode;
  message?: string;
}
