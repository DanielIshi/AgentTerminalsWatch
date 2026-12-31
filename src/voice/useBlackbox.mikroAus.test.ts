/**
 * @vitest-environment jsdom
 *
 * GH#5915: "Mikro aus" stoppt die Daueraufnahme.
 * Daniel 04.12.2026: "haendisch kann man es trotzdem deaktivieren. Also offline stellen,
 * das muss immer machbar sein." Blackbox (Daniel 11.12.) laeuft in jedem Modus, aber nicht bei Mikro aus.
 */
import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBlackbox } from "./useBlackbox";

class FakeRecorder {
  static isTypeSupported() { return true; }
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(500)]) });
  }
}

let trackStop: ReturnType<typeof vi.fn>;
let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  trackStop = vi.fn();
  getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] }));
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
});

afterEach(() => { vi.useRealTimers(); });

const client = () => ({ postBlackbox: vi.fn(async () => ({ text: "" })) });

describe("useBlackbox bei Mikro aus (GH#5915)", () => {
  it("Mikro aus: kein getUserMedia, 60 s lang kein Upload", async () => {
    const c = client();
    renderHook(() => useBlackbox(c, () => "idle", undefined, false));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(c.postBlackbox).not.toHaveBeenCalled();
  });

  it("Mikro an -> aus: Spuren gestoppt, danach kein Upload mehr; wieder an: laeuft wieder", async () => {
    const c = client();
    const { rerender } = renderHook(({ an }) => useBlackbox(c, () => "idle", undefined, an), {
      initialProps: { an: true },
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(c.postBlackbox).toHaveBeenCalledTimes(1);

    rerender({ an: false });
    expect(trackStop).toHaveBeenCalled();
    const bisher = c.postBlackbox.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(c.postBlackbox.mock.calls.length).toBe(bisher);

    rerender({ an: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(c.postBlackbox.mock.calls.length).toBeGreaterThan(bisher);
  });

  it("ohne Angabe bleibt die Blackbox an (Daueraufnahme 11.12.)", async () => {
    const c = client();
    renderHook(() => useBlackbox(c, () => "idle"));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(c.postBlackbox).toHaveBeenCalledTimes(1);
  });
});
