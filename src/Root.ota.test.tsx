// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ jetzt: vi.fn(async () => {}), busy: () => false, speaking: (_v: boolean) => {}, voice: (_v: any) => {} }));
vi.mock("./ota/useOta", () => ({ useOta: (busy: () => boolean) => {
  hooks.busy = busy;
  return { native: false, last: "", pending: "", laufend: "abc1234", jetzt: hooks.jetzt };
} }));
vi.mock("./voice/VoiceScreen", () => ({ default: (p: any) => { hooks.voice = p.onState; return null; } }));
vi.mock("./App", () => ({ default: () => null }));
vi.mock("./chat/useCeoFeed", () => ({ useSpracheClient: () => null, useCeoFeed: () => ({ items: [] }) }));
vi.mock("./chat/vorleser", () => ({ Vorleser: class {
  lastError = "";
  constructor(opts: any) { hooks.speaking = opts.onSpeaking; }
  clear() {}
  noteSpoken() {}
  async drain() {}
} }));
import Root from "./Root";
afterEach(cleanup);

it("verschiebt Updates waehrend Vorlesen und Aufnahme, erlaubt sie beim reinen Zuhoeren", async () => {
  render(<Root />);
  expect(hooks.busy()).toBe(false);
  await act(async () => { hooks.speaking(true); });
  expect(hooks.busy()).toBe(true);
  await act(async () => { hooks.speaking(false); });
  expect(hooks.busy()).toBe(false);
  await act(async () => { hooks.voice({ phase: "recording" }); });
  expect(hooks.busy()).toBe(true);
  await act(async () => { hooks.voice({ phase: "idle" }); });
  expect(hooks.busy()).toBe(false);
});

it("Info zeigt die laufende Version und einen Knopf, der sofort aktualisiert (Daniel 04.12.)", async () => {
  const { getAllByText, getByText, findByText } = render(<Root />);
  await act(async () => { getAllByText("Info")[0].click(); });
  expect(await findByText(/abc1234/)).toBeTruthy();
  await act(async () => { getByText("Jetzt aktualisieren").click(); });
  expect(hooks.jetzt).toHaveBeenCalledTimes(1);
});
