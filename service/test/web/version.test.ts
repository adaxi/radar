import { describe, expect, it } from "vitest";
import { shortCommit } from "../../src/version.js";
import { SERVICE_VERSION } from "../../src/web/assets.js";
import { html } from "../../src/web/html.js";
import { layout } from "../../src/web/views.js";

// 007 R1.7: which build is running.
describe("build footer (007 R1.7)", () => {
  it("shows the version and commit on signed-in pages only", () => {
    const signedIn = String(layout("Devices", html`<p>x</p>`, { signedIn: true }));
    expect(signedIn).toContain(`<footer class="build">radar ${SERVICE_VERSION} · dev</footer>`);
    expect(String(layout("Sign in", html`<p>x</p>`))).not.toContain('class="build"');
    expect(String(layout("Emulator", html`<p>x</p>`, { signedIn: true, bare: true }))).not.toContain('class="build"');
  });

  it("shortens a commit SHA like git does", () => {
    expect(shortCommit("0ccaea0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f")).toBe("0ccaea0");
    expect(shortCommit("dev")).toBe("dev");
  });
});
