/**
 * clawd GH#6168 (Daniel 02.01.2027): ATW am Laptop als installierbare Web-App, ein Klick auf das
 * Desktop-Symbol oeffnet direkt die Galerie. Hinter der Web-Anmeldung laedt Chrome das Manifest nur
 * mit crossorigin="use-credentials".
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { istGalerieStart } from "./galerieStart";

const WURZEL = join(__dirname, "..");

describe("installierbare Web-App", () => {
  const html = readFileSync(join(WURZEL, "index.html"), "utf8");
  const manifest = JSON.parse(readFileSync(join(WURZEL, "public", "manifest.webmanifest"), "utf8"));

  it("index.html verlinkt das Manifest mit Anmeldedaten", () => {
    expect(html).toMatch(/<link rel="manifest" href="\.\/manifest\.webmanifest" crossorigin="use-credentials"\s*\/?>/);
  });

  it("Manifest: eigenes Fenster, Start direkt in der Galerie, relativ zu /atw/", () => {
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("./#galerie");
    expect(manifest.scope).toBe("./");
    expect(manifest.name).toBeTruthy();
  });

  it("Symbole 192 und 512 liegen im Auslieferungsordner", () => {
    const groessen = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(groessen).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const i of manifest.icons) expect(existsSync(join(WURZEL, "public", i.src))).toBe(true);
  });
});

describe("Start mit #galerie", () => {
  it("erkennt #galerie", () => {
    expect(istGalerieStart("#galerie")).toBe(true);
  });
  it("sonst nicht", () => {
    expect(istGalerieStart("")).toBe(false);
    expect(istGalerieStart("#fernseher")).toBe(false);
    expect(istGalerieStart("#galerie-x")).toBe(false);
  });
});
