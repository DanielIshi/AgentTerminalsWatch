import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

// Ein Commit-Hash fuer Web und APK: APP_COMMIT aus der Umgebung (scripts/release.sh setzt
// ihn fuer beide Builds), sonst der Hash des Arbeitsstands.
function gitCommit(): string {
  if (process.env.APP_COMMIT) return process.env.APP_COMMIT;
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "dev";
  }
}
const commit = gitCommit();
const builtAt = new Date().toISOString();

// dist/version.json: dieselbe Angabe, die Web-Footer und APK zeigen. Damit laesst sich
// von aussen pruefen, welcher Commit gerade ausgeliefert wird.
function versionJson(): Plugin {
  return {
    name: "atw-version-json",
    closeBundle() {
      mkdirSync("dist", { recursive: true });
      writeFileSync("dist/version.json", JSON.stringify({ commit, builtAt }) + "\n");
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  // Relative Asset-Pfade (Befund 16.08.2026, GH#1059-Wirkungsprüfung).
  //
  // Ohne `base` erzeugt Vite absolute Pfade ab Domainwurzel:
  //     HTML referenziert   /assets/index-*.js            -> HTTP 404
  //     Bundle liegt unter  /apps/atw/assets/index-*.js   -> HTTP 200
  // Die App wird unter einem Unterverzeichnis ausgeliefert, der Browser
  // sucht das Bundle an der Wurzel und rendert nichts.
  //
  // Unbemerkt geblieben, weil /apps/atw/ HTTP 200 mit 330 Bytes und leerem
  // <div id="root"> liefert. Jeder HTTP- oder Textprüfer bestätigt das als
  // gesund — nur ein echter Browser sieht, dass die App nicht startet.
  // Sie war an ZWEI URLs als "live" registriert und doppelt als gesund
  // gezählt.
  //
  // "./" statt "/apps/atw/": die App ist unter zwei Pfaden erreichbar
  //     agentic-movers.com/apps/atw/
  //     apps.agentic-movers.com/atw/
  // Ein absoluter Basispfad repariert genau einen davon und schreibt den
  // anderen fest. Relative Pfade tragen unter beiden.
  base: "./",
  plugins: [react(), versionJson()],
  define: {
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILT__: JSON.stringify(builtAt),
  },
  build: {
    outDir: "dist",
  },
});
