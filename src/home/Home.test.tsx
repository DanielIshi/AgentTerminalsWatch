// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Home, { type HomeProps } from "./Home";

beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base: HomeProps = {
  phase: "idle", level: 0, agent: "CEO", agents: [{ id: "CEO", label: "CEO" }], onAgent: () => undefined,
  holdMode: true, onMode: () => undefined, statusText: "Bereit", orbLabel: "Halten zum Sprechen", orbDisabled: false,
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
    expect(screen.getByText("Halten zum Sprechen", { selector: ".home-hint" })).toBeTruthy();
    rerender(<Home {...base} textIn="x" quelle="Server" error="Sprachausgabe: kaputt" />);
    expect(screen.getByText("Sprachausgabe: kaputt")).toBeTruthy();
    expect(screen.getByTestId("du-text").textContent).toContain("x");
  });
});
