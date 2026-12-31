// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./App", () => ({ default: () => <div /> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));

import Root from "./Root";

beforeEach(() => {
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Kachel Browser live", () => {
  it("ein Tipp oeffnet die Ansicht extern, ohne eigene Zwischenseite", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<Root />);
    fireEvent.click(await screen.findByRole("button", { name: /Browser live/ }));
    expect(open).toHaveBeenCalledWith("https://agentic-movers.com/vnc-biz/live.html", "_blank", "noopener");
  });
});
