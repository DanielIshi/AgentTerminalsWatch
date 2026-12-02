// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readHintergrund, writeHintergrund, HINTERGRUND_KEY } from "./hintergrund";

beforeEach(() => localStorage.clear());

describe("Im Hintergrund vorlesen", () => {
  it("Standard ist AN", () => {
    expect(readHintergrund()).toBe(true);
  });
  it("Schalter wird gespeichert und gelesen", () => {
    writeHintergrund(false);
    expect(localStorage.getItem(HINTERGRUND_KEY)).toBe("0");
    expect(readHintergrund()).toBe(false);
    writeHintergrund(true);
    expect(readHintergrund()).toBe(true);
  });
});
