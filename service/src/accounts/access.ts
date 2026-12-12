// Who may do what with a device (010 design "Access to devices"): admins everything
// (R6.5), the owner everything (R4.3), members everything but unlinking, removing and
// sharing (R9.4), anyone else nothing, as if the device didn't exist (R4.4).

import type { Role } from "../store/schema.js";

export type Access = "owner" | "member" | "admin" | null;

/** The signed-in account asking; `email` is normalised (R1.11). */
export type Viewer = { accountId: string; email: string; role: Role };

/**
 * `sharedWith`: the addresses the device is shared with (`device_shares.email`). A share
 * counts once the account with that address exists, which a signed-in viewer's does (R9.2).
 */
export function access(viewer: Viewer, device: { owner_id: string | null }, sharedWith: readonly string[]): Access {
  if (viewer.role === "admin") return "admin";
  if (device.owner_id !== null && device.owner_id === viewer.accountId) return "owner";
  if (sharedWith.includes(viewer.email)) return "member";
  return null;
}

/** Unlink, remove and choose who it's shared with: owner and admins only (R4.3, R6.5, R9.4). */
export function canManage(a: Access): a is "owner" | "admin" {
  return a === "owner" || a === "admin";
}
