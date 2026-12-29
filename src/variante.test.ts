import { describe, expect, it } from "vitest";
import { FUER_DANIEL_URL, istDanielsFassung } from "./variante";

describe("Daniels Fassung", () => {
  it("Ziel-URL exakt", () => {
    expect(FUER_DANIEL_URL).toBe("https://agentic-movers.com/bauakte/fuer_daniel.html");
  });
  it("nur die applicationId mit Endung .daniel ist Daniels Fassung", () => {
    expect(istDanielsFassung("com.spocky.agentterminals.daniel")).toBe(true);
    expect(istDanielsFassung("com.spocky.agentterminals")).toBe(false);
    expect(istDanielsFassung("")).toBe(false);
    expect(istDanielsFassung(undefined)).toBe(false);
  });
});
