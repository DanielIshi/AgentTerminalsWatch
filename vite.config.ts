import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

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

// Wachwort-Assets (ONNX-Runtime-wasm + drei Modelle, ~18 MB) liegen NICHT im OTA-Bundle: das ZIP war mit
// ihnen von 242 KB auf 7,1 MB gewachsen (cd80427). Sie liegen versioniert unter <ATW_ASSET_BASE>/<hash>/
// und werden erst im Modus WACHWORT geladen. Der Hash deckt alle Dateien ab; aendert sich eine, entsteht ein
// neuer Ordner, aeltere App-Staende behalten ihre Dateien.
const ORT_DIST = "node_modules/onnxruntime-web/dist";
const WAKE_FILES: [string, string][] = [
  ["extern/wakeword/melspectrogram.onnx", "melspectrogram.onnx"],
  ["extern/wakeword/embedding_model.onnx", "embedding_model.onnx"],
  ["extern/wakeword/hey_jarvis_v0.1.onnx", "hey_jarvis_v0.1.onnx"],
  [`${ORT_DIST}/ort-wasm-simd-threaded.wasm`, "ort-wasm-simd-threaded.wasm"],
  [`${ORT_DIST}/ort-wasm-simd-threaded.mjs`, "ort-wasm-simd-threaded.mjs"],
];
const WAKE_ASSET_BASE = (process.env.ATW_ASSET_BASE ?? "https://apps.agentic-movers.com/atw-assets/wakeword").replace(/\/$/, "");
const wakeHash = (() => {
  const h = createHash("sha256");
  for (const [src, name] of WAKE_FILES) h.update(name).update(readFileSync(src));
  return h.digest("hex").slice(0, 12);
})();

// Legt die Dateien nach <stage>/<hash>/ und schreibt <stage>/current (= Hash) fuer scripts/release.sh.
function wakeAssets(): Plugin {
  return {
    name: "atw-wake-assets",
    closeBundle() {
      const stage = process.env.ATW_WAKE_STAGE ?? "build/wake-assets";
      const dir = join(stage, wakeHash);
      mkdirSync(dir, { recursive: true });
      for (const [src, name] of WAKE_FILES) copyFileSync(src, join(dir, name));
      writeFileSync(join(stage, "current"), wakeHash + "\n");
    },
  };
}

// dist/version.json: dieselbe Angabe, die Web-Footer und APK zeigen. Damit laesst sich
// von aussen pruefen, welcher Commit gerade ausgeliefert wird.
function versionJson(): Plugin {
  let outDir = "dist";
  return {
    name: "atw-version-json",
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "version.json"), JSON.stringify({ commit, builtAt }) + "\n");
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
  // Die "extern-wasm"-Variante von onnxruntime-web buendelt die wasm nicht ins Bundle (Bedingung
  // onnxruntime-web-use-extern-wasm in den Paket-exports); die Pfade setzt browser.ts ueber env.wasm.wasmPaths.
  resolve: { conditions: ["onnxruntime-web-use-extern-wasm"] },
  plugins: [react(), versionJson(), wakeAssets()],
  define: {
    __WAKE_ASSET_BASE__: JSON.stringify(`${WAKE_ASSET_BASE}/${wakeHash}/`),
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILT__: JSON.stringify(builtAt),
  },
  build: {
    outDir: "dist",
  },
});
