// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";

vi.mock("./api", () => ({
  fetchAgents: async () => [
    { name: "CEO", server: "netcup1", state: "ACTIVE", technical_state: "", role: "CEO", session: "CEO" },
    { name: "D599", server: "netcup2", state: "OFF", technical_state: "", role: "HoG", session: null },
  ],
  fetchServers: async () => [],
}));
vi.mock("./chat/hintergrund", async (o) => ({ ...(await o<typeof import("./chat/hintergrund")>()), dienstVerfuegbar: () => false }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: { notifyAppReady: async () => undefined, current: async () => ({ bundle: { id: "builtin", version: "" } }), addListener: async () => ({ remove() {} }) } }));
import Root from "./Root";
import { cockpitUrl } from "./home/tiles";

const TERM = "https://dashboard.agentic-movers.com/cockpit/term/?arg=CEO";

describe("Agentenliste -> Cockpit", () => {
  const open = vi.fn();
  beforeEach(() => { localStorage.setItem("CapacitorStorage.voice.user", "u"); localStorage.setItem("CapacitorStorage.voice.password", "p");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))); vi.stubGlobal("open", open); open.mockClear(); });
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const liste = async () => {
    render(<Root />);
    fireEvent.click(screen.getAllByRole("button", { name: "Agenten" })[0]);
    return screen.findByRole("button", { name: "Fenster von CEO öffnen" });
  };

  it("App: Tipp oeffnet das Terminal des Agenten im Browser", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    fireEvent.click(await liste());
    expect(open).toHaveBeenCalledWith(TERM, "_blank", "noopener");
  });

  it("Web: Tipp zeigt es in der Seite, zurueck fuehrt zur Liste", async () => {
    fireEvent.click(await liste());
    expect(screen.getByTitle("CEO").getAttribute("src")).toBe(TERM);
    fireEvent.click(screen.getByRole("button", { name: "‹ Agenten" }));
    expect(await screen.findByRole("button", { name: "Fenster von CEO öffnen" })).toBeTruthy();
  });

  it("ausgeschalteter Agent ist nicht antippbar; Raster ist erreichbar", async () => {
    await liste();
    expect((screen.getByRole("button", { name: /D599: aus/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Agent-Cockpit/ }));
    expect(screen.getByTitle("Agent-Cockpit").getAttribute("src")).toBe("https://dashboard.agentic-movers.com/cockpit/agenten.html");
  });

  it("nimmt keine fremden Namen in die Adresse", () => {
    expect(() => cockpitUrl("CEO&arg=x")).toThrow();
  });
});
