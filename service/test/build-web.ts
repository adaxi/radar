import { execFileSync } from "node:child_process";

// Browser tests load the compiled emulator/map modules from dist/web (009/T2).
export default function setup(): void {
  execFileSync("npx", ["tsc", "-p", "tsconfig.web.json"], { stdio: "inherit" });
}
