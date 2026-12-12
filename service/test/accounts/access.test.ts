import { describe, expect, it } from "vitest";
import { access, canManage, type Access, type Viewer } from "../../src/accounts/access.js";
import type { Role } from "../../src/store/schema.js";

// 010 R4.3, R4.4, R6.5, R9.4 — access() for every role × relation (design "Access to devices").
describe("access()", () => {
  const viewer = (role: Role): Viewer => ({ accountId: "acc_me", email: "me@example.com", role });
  const relations = {
    owner: { device: { owner_id: "acc_me" }, shares: ["friend@example.com"] },
    member: { device: { owner_id: "acc_other" }, shares: ["friend@example.com", "me@example.com"] },
    "owner and member": { device: { owner_id: "acc_me" }, shares: ["me@example.com"] },
    stranger: { device: { owner_id: "acc_other" }, shares: ["friend@example.com"] },
    "owner-less (from before accounts)": { device: { owner_id: null }, shares: [] },
  } as const;
  const expected: Record<Role, Record<keyof typeof relations, Access>> = {
    // R6.5: an admin can do everything an owner can, on any device.
    admin: { owner: "admin", member: "admin", "owner and member": "admin", stranger: "admin", "owner-less (from before accounts)": "admin" },
    // R4.3: own devices and those shared with them; R4.4: nothing else.
    user: { owner: "owner", member: "member", "owner and member": "owner", stranger: null, "owner-less (from before accounts)": null },
  };

  for (const role of ["admin", "user"] as const) {
    for (const [relation, { device, shares }] of Object.entries(relations)) {
      const want = expected[role][relation as keyof typeof relations];
      it(`R4.3, R4.4, R6.5: ${role} × ${relation} → ${want ?? "none"}`, () => {
        expect(access(viewer(role), device, shares)).toBe(want);
      });
    }
  }

  it("R4.4: a share for another address, or an empty owner id, gives no access", () => {
    expect(access(viewer("user"), { owner_id: "acc_other" }, ["ME@example.com.evil"])).toBeNull();
    expect(access({ accountId: "", email: "x@example.com", role: "user" }, { owner_id: null }, [])).toBeNull();
  });

  it("R4.3, R9.4: only owner and admin may unlink, remove and share; members and strangers may not", () => {
    expect(canManage("owner")).toBe(true);
    expect(canManage("admin")).toBe(true);
    expect(canManage("member")).toBe(false);
    expect(canManage(null)).toBe(false);
  });
});
