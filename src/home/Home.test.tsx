// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Home, { type HomeProps } from "./Home";

beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base: HomeProps = {
  phase: "idle", agent: "CEO", agents: [{ id: "CEO", label: "CEO" }], onAgent: () => undefined,
  uiState: "hoert", orbLevel: 0, statusText: "Hört zu", orbLabel: "Tippen: Freihand an", orbDisabled: false,
  orbHandlers: {}, textIn: "", textOut: "", liveText: "", latencyLine: "", quelle: "", error: "", info: "", onTile: () => undefined,
};

describe("Home: Transkript und Latenz", () => {
  it("waehrend des Sprechens erscheint das Teilergebnis sofort, hervorgehoben als live", () => {
    render(<Home {...base} phase="recording" liveText="hallo wie" />);
    const el = screen.getByTestId("du-text");
    expect(el.textContent).toContain("hallo wie");
    expect(el.getAttribute("data-live")).toBe("1");
  });

  it("danach: erkannter Text mit Quelle, darunter Antworttext und Latenzzeile", () => {
    render(
      <Home {...base} textIn="hallo wie geht es" quelle="Gerät" textOut="gut, danke" latencyLine="Gerät 1. Wort 380 ms · gesamt 4,6 s" />,
    );
    const du = screen.getByTestId("du-text");
    expect(du.textContent).toContain("hallo wie geht es");
    expect(du.textContent).toContain("Gerät");
    expect(du.getAttribute("data-live")).toBeNull();
    expect(screen.getByTestId("reply-text").textContent).toBe("gut, danke");
    expect(screen.getByTestId("latency").textContent).toContain("Gerät 1. Wort 380 ms");
  });

  it("ohne Text zeigt es den Hinweis, bei Fehler den Fehler (und weiter den Text)", () => {
    const { rerender } = render(<Home {...base} />);
    expect(screen.queryByTestId("du-text")).toBeNull();
    expect(screen.getByText("Tippen: Freihand an", { selector: ".home-hint" })).toBeTruthy();
    rerender(<Home {...base} textIn="x" quelle="Server" error="Sprachausgabe: kaputt" />);
    expect(screen.getByText("Sprachausgabe: kaputt")).toBeTruthy();
    expect(screen.getByTestId("du-text").textContent).toContain("x");
  });
});

describe("Abspielknopf je Agent-Nachricht", () => {
  it("oben an der Antwort und im Gesamt-Verlauf: Klick ruft onPlay mit genau diesem Text; laufend zeigt Stopp", () => {
    const onPlay = vi.fn();
    const hist = [{ who: "user" as const, text: "frage", von: "daniel" }, { who: "agent" as const, text: "antwort eins", von: "ceo" }];
    const { rerender } = render(<Home {...base} textOut="antwort eins" chatHistory={hist} onPlay={onPlay} playingText="" />);
    fireEvent.click(screen.getByRole("button", { name: "Antwort vorlesen" }));
    expect(onPlay).toHaveBeenLastCalledWith("antwort eins");
    fireEvent.click(screen.getByRole("button", { name: "Gesamten Frage-Antwort-Verlauf ein- oder ausblenden" }));
    const drawer = screen.getByLabelText("Gesamter Gesprächsverlauf");
    expect(drawer.querySelectorAll(".play-btn").length).toBe(1); // nur Agent-Nachrichten, nicht Daniels
    fireEvent.click(drawer.querySelector(".play-btn")!);
    expect(onPlay).toHaveBeenLastCalledWith("antwort eins");
    rerender(<Home {...base} textOut="antwort eins" chatHistory={hist} onPlay={onPlay} playingText="antwort eins" />);
    expect(screen.getAllByRole("button", { name: "Vorlesen stoppen" }).length).toBe(2);
  });
});

it("zeigt alle geladenen Nachrichten mit ihrem urspruenglichen Absender", () => {
  const chatHistory = Array.from({ length: 45 }, (_, i) => ({ who: "agent" as const, text: `Nachricht ${i}`, von: i === 0 ? "ICT" : "CEO" }));
  render(<Home {...base} agent="Marketing" chatHistory={chatHistory} />);
  fireEvent.click(screen.getByRole("button", { name: "Gesamten Frage-Antwort-Verlauf ein- oder ausblenden" }));
  expect(screen.getByText("Nachricht 0", { exact: false }).textContent).toContain("ICT:");
  expect(screen.getByText("Nachricht 44", { exact: false }).textContent).toContain("CEO:");
});
