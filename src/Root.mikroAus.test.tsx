// @vitest-environment jsdom
/** Daniel 31.12.2026: "Mikro aus" = nur sehen und freigeben, Ton laeuft ueber den Claude-Voice-Modus. */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./App", () => ({ default: () => <div /> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));
import Root from "./Root";

beforeEach(() => {
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("atw.vorlesen", "1");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it("Mikro aus laesst das Vorlesen ruhen, Mikro an nimmt es wieder auf", async () => {
  render(<Root />);
  expect(await screen.findByText("Vorlesen an")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Mikro ausschalten" }));
  expect(await screen.findByText("Vorlesen ruht")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Mikro einschalten" }));
  expect(await screen.findByText("Vorlesen an")).toBeTruthy();
});
