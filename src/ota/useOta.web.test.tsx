// @vitest-environment jsdom
import React from "react";
import { render, act, cleanup } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock("@capgo/capacitor-updater", () => ({
  CapacitorUpdater: { notifyAppReady: vi.fn(), addListener: vi.fn() },
}));

vi.mock("../buildInfo", () => ({
  APP_COMMIT: "abc1234",
  APP_BUILT: "2026-11-29T18:00:00Z",
  laufzeit: { ota: "" },
}));

import { useOta } from "./useOta";
import { laufzeit } from "../buildInfo";

function Harness({ busy }: { busy: () => boolean }) {
  const s = useOta(busy);
  return <div data-testid="ota">{`${s.last}|${s.pending}`}</div>;
}

describe("useOta (Web-Auto-Reload)", () => {
  const reloadMock = vi.fn();
  const origLocation = window.location;

  beforeEach(() => {
    vi.useFakeTimers();
    reloadMock.mockReset();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...origLocation, reload: reloadMock },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", { configurable: true, value: origLocation });
  });

  it("laedt automatisch neu, wenn version.json neuen Commit meldet und idle", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ commit: "def5678" }),
    }));
    render(<Harness busy={() => false} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it("laedt NICHT waehrend aktivem Gespraech (busy=true), sondern erst danach", async () => {
    let isBusy = true;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ commit: "def5678" }),
    }));
    render(<Harness busy={() => isBusy} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(reloadMock).not.toHaveBeenCalled();

    isBusy = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it("laedt NICHT nach Unmount bei ausstehendem fetch", async () => {
    let resolveFetch!: (v: unknown) => void;
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise((r) => { resolveFetch = r; })));
    const { unmount } = render(<Harness busy={() => false} />);
    unmount();
    resolveFetch({ ok: true, json: async () => ({ commit: "def5678" }) });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("setzt pending zurueck, wenn Manifest wieder den aktuellen Commit meldet", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ commit: "def5678" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ commit: "abc1234" }) });
    vi.stubGlobal("fetch", fetchMock);
    const { getByTestId } = render(<Harness busy={() => true} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(getByTestId("ota").textContent).toBe("update-ready|def5678");
    expect(laufzeit.ota).toBe("web-update-ready");

    // Sichtbarkeit loest zweiten checkWeb aus -> gleicher Commit setzt pending zurueck
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getByTestId("ota").textContent).toBe("current|");
    expect(laufzeit.ota).toBe("web-current");
  });
  it("prueft wartende Updates erneut und laedt nach einem Rollback nicht neu", async () => {
    let busy = true;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ commit: "def5678" }) })
      .mockResolvedValue({ ok: true, json: async () => ({ commit: "abc1234" }) });
    vi.stubGlobal("fetch", fetchMock);
    const { getByTestId } = render(<Harness busy={() => busy} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    busy = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getByTestId("ota").textContent).toBe("current|");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("startet bei Sichtbarkeit und Intervall keinen zweiten parallelen Manifestabruf", async () => {
    let resolveFetch!: (v: unknown) => void;
    const fetchMock = vi.fn().mockReturnValue(new Promise((r) => { resolveFetch = r; }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness busy={() => false} />);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch({ ok: true, json: async () => ({ commit: "abc1234" }) });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("laedt ein wartendes Update bei fehlgeschlagener Nachpruefung nicht neu", async () => {
    let busy = true;
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ commit: "def5678" }) })
      .mockRejectedValue(new TypeError("offline")));
    render(<Harness busy={() => busy} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    busy = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(reloadMock).not.toHaveBeenCalled();
  });

});
