/**
 * GH#5342 Rest: Die Agentenliste zeigte Kill-/Respawn-Knoepfe, die auf dem
 * Geraet nie wirkten. api.ts schickt sie an /atw-api/agents/<name>/kill bzw.
 * /respawn; die App laeuft unter https://localhost (Capacitor), dort gibt es
 * keinen /atw-api-Proxy, und SPRACHE bietet nur GET /api/atw/agents|servers
 * (api.ts:50 "kill/restart/respawn nicht"). Ein Knopf ohne Wirkung meldet
 * trotzdem "Kill queued" oder "failed" per alert(). Bis ein echter Weg
 * existiert, werden die Knoepfe nicht angezeigt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const APP = readFileSync(join(__dirname, "App.tsx"), "utf8");

describe("GH#5342: keine wirkungslosen Kill-/Respawn-Knoepfe", () => {
  it("rendert keinen Kill-Knopf", () => {
    expect(APP).not.toMatch(/>\s*Kill\s*</);
  });

  it("rendert keinen Respawn-Knopf", () => {
    expect(APP).not.toMatch(/>\s*Respawn\s*</);
  });

  it("ruft killAgent/respawnAgent nicht mehr auf", () => {
    expect(APP).not.toMatch(/\bkillAgent\(/);
    expect(APP).not.toMatch(/\brespawnAgent\(/);
  });
});
