// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const appId = vi.hoisted(() => ({ id: "" }));
vi.mock("./App", () => ({ default: () => <div /> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));
vi.mock("./variante", async (orig) => ({
  ...(await orig<typeof import("./variante")>()),
  leseAppId: async () => appId.id,
}));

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

describe("Knopf Fuer Daniel", () => {
  it("erscheint in Daniels Fassung und oeffnet exakt die Bauakte extern", async () => {
    appId.id = "com.spocky.agentterminals.daniel";
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<Root />);
    const nav = within(screen.getByRole("navigation"));
    const knopf = await nav.findByRole("button", { name: "Für Daniel" });
    fireEvent.click(knopf);
    expect(open).toHaveBeenCalledWith("https://agentic-movers.com/bauakte/fuer_daniel.html", "_blank", "noopener");
  });

  it("fehlt in der verkauften Fassung", async () => {
    appId.id = "com.spocky.agentterminals";
    render(<Root />);
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    await waitFor(() => expect(within(screen.getByRole("navigation")).queryByRole("button", { name: "Für Daniel" })).toBeNull());
  });
});
