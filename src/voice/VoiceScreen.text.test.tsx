// @vitest-environment jsdom
/**
 * Tippen statt Sprechen: Eingabefeld auf dem Startbildschirm. Gleicher Weg wie Sprache
 * (POST /api/agent an den gewaehlten Agenten, danach /api/tts zum Vorlesen), nur ohne STT.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("./playback", async (orig) => {
  const real = await orig<typeof import("./playback")>();
  return { ...real, playAudioB64: vi.fn(async () => undefined) };
});
vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return { ...real, openMic: vi.fn(async () => { throw new Error("kein Mikrofon im Test"); }) };
});

import VoiceScreen from "./VoiceScreen";
import { playAudioB64 } from "./playback";

const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
let calls: { url: string; body: string }[] = [];

beforeEach(() => {
  calls = [];
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.autoListen", "0");
  localStorage.setItem("CapacitorStorage.voice.agent", "ICT");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({ url: path, body: String(init?.body ?? "") });
      if (path.endsWith("/api/auth/login")) return json({ token: "t" });
      if (path.endsWith("/api/agent")) return json({ antwort: "Antwort vom Agenten", dauer_agent_s: 0.5 });
      if (path.endsWith("/api/tts")) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      return new Response("nicht erwartet", { status: 500 });
    }),
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Texteingabe auf dem Startbildschirm", () => {
  it("Enter sendet an den gewaehlten Agenten, zeigt Frage und Antwort und liest die Antwort vor", async () => {
    render(<VoiceScreen />);
    const input = (await screen.findByLabelText("Nachricht tippen")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Hallo ICT  " } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    await waitFor(() => expect(screen.getByTestId("reply-text").textContent).toBe("Antwort vom Agenten"));
    const agent = calls.find((c) => c.url.endsWith("/api/agent"))!;
    expect(JSON.parse(agent.body)).toEqual({ text: "Hallo ICT", agent: "ICT" });
    const tts = calls.find((c) => c.url.endsWith("/api/tts"))!;
    expect(JSON.parse(tts.body)).toEqual({ text: "Antwort vom Agenten" });
    await waitFor(() => expect(playAudioB64).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("du-text").textContent).toContain("Hallo ICT");
    expect(screen.getByTestId("du-text").textContent).toContain("Text");
    expect(input.value).toBe("");
  });

  it("leere Eingabe: Senden gesperrt, kein Aufruf", async () => {
    render(<VoiceScreen />);
    const input = await screen.findByLabelText("Nachricht tippen");
    fireEvent.change(input, { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Senden" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(calls.some((c) => c.url.endsWith("/api/agent"))).toBe(false);
  });
});
