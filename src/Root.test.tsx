// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./App", () => ({ default: () => <div data-testid="agents-view">Agenten-Ansicht</div> }));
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
});

describe("Root", () => {
  it("Ansichtswechsel haengt den Voice-Bildschirm NICHT aus (laufendes Gespraech bleibt)", async () => {
    render(<Root />);
    const orb = await screen.findByRole("button", { name: /Halten: sprechen/ });
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Agenten" }));
    await waitFor(() => expect(screen.getByTestId("agents-view")).toBeTruthy());
    // dasselbe DOM-Element, nur ausgeblendet
    expect(orb.isConnected).toBe(true);
    expect((orb.closest(".vs-host") as HTMLElement).style.display).toBe("none");
    // zurueck
    fireEvent.click(screen.getByRole("button", { name: "Zurück zur Sprache" }));
    await waitFor(() => expect((orb.closest(".vs-host") as HTMLElement).style.display).toBe("block"));
    expect(orb.isConnected).toBe(true);
  });

  it("zeigt den Commit im Footer und in der Info", async () => {
    render(<Root />);
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    expect(screen.getByText(/build dev/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Info" }));
    expect((await screen.findByTestId("commit")).textContent).toBe("dev");
  });

  it("Kachel Dienste oeffnet die Fassade", async () => {
    render(<Root />);
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    fireEvent.click(screen.getByRole("button", { name: "Dienste" }));
    const frame = (await screen.findByTitle("Dienste")) as HTMLIFrameElement;
    expect(frame.src).toBe("http://100.110.77.80:8940/"); // jsdom laeuft auf http: Tailscale-Adresse hat Vorrang
  });

  it("GH#5142 #40: Mini-Orb erscheint auf jeder Unterseite und fuehrt zur Sprach-Ansicht zurueck", async () => {
    render(<Root />);
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    // Auf Unterseite wechseln
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Agenten" }));
    await waitFor(() => expect(screen.getByTestId("agents-view")).toBeTruthy());
    // Mini-Orb muss auf der Unterseite sichtbar und anklickbar sein
    const miniOrb = screen.getByRole("button", { name: "Zurück zur Sprache" });
    expect(miniOrb).toBeTruthy();
    expect(miniOrb.className).toContain("mini-orb");
    // Klick auf Mini-Orb bringt zurueck zur Sprach-Ansicht
    fireEvent.click(miniOrb);
    await waitFor(() => expect(screen.queryByTestId("agents-view")).toBeFalsy());
    // Info-Seite: ebenfalls Mini-Orb pruefen
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Info" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Info" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Zurück zur Sprache" }).className).toContain("mini-orb");
  });
});
