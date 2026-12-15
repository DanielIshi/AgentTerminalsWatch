/**
 * GH#5142 #48: Landingpage enthaelt den Voice-Modus-Abschnitt.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const LP = readFileSync(join(__dirname, "../landingpage/index.html"), "utf-8");

describe("Landingpage Voice-Modus-Sektion (#48)", () => {
  it("enthaelt Abschnitt 'Live Voice'", () => {
    expect(LP).toContain("Live Voice");
  });
  it("erklaert Freihand-Modus", () => {
    expect(LP).toContain("Freihand");
  });
  it("erklaert Barge-in (Unterbrechen)", () => {
    expect(LP).toMatch(/unterbrech|barge.in/i);
  });
  it("erklaert Hintergrund-Vorlesen", () => {
    expect(LP).toContain("Hintergrund");
  });
  it("hat section id=live-voice fuer direkte Verlinkung", () => {
    expect(LP).toContain('id="live-voice"');
  });
});
