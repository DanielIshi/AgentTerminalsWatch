// @vitest-environment jsdom
import React from "react";
import { render, act, cleanup } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";

const state = vi.hoisted(() => ({ result: "current", pending: null as { commit: string } | null, lastError: "" }));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capgo/capacitor-updater", () => ({
  CapacitorUpdater: { notifyAppReady: vi.fn(), addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }) },
}));
vi.mock("./updater", () => ({
  OtaController: class {
    get pending() { return state.pending; }
    get lastError() { return state.lastError; }
    async check() { return state.result; }
    async activateIfAllowed() { return false; }
    onUpdateFailed() {}
  },
}));

import { useOta, otaZustand } from "./useOta";
import { laufzeit } from "../buildInfo";

function Harness() {
  useOta(() => false);
  return null;
}

async function lauf() {
  render(<Harness />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
}

afterEach(() => {
  cleanup();
  laufzeit.ota = "";
});

describe("useOta setzt laufzeit.ota (native)", () => {
  it("current", async () => {
    Object.assign(state, { result: "current", pending: null, lastError: "" });
    await lauf();
    expect(laufzeit.ota).toBe("current");
  });
  it("downloaded mit pending-Commit", async () => {
    Object.assign(state, { result: "downloaded", pending: { commit: "40fd031" }, lastError: "" });
    await lauf();
    expect(laufzeit.ota).toBe("downloaded:40fd031");
  });
  it("error mit den ersten 60 Zeichen der Ursache", async () => {
    Object.assign(state, { result: "error", pending: null, lastError: "x".repeat(100) });
    await lauf();
    expect(laufzeit.ota).toBe(`error:${"x".repeat(60)}`);
  });
});

describe("otaZustand", () => {
  it("blocked und pending ohne Fehlertext", () => {
    expect(otaZustand("blocked", undefined, "alt")).toBe("blocked");
    expect(otaZustand("pending", "abc", "")).toBe("pending:abc");
  });
});
