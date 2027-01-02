// @vitest-environment jsdom
/** Daniel 02.01.2027: Die App startet immer manuell mit ausgeschaltetem Mikrofon, auch wenn zuletzt Freihand lief. */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ openMic: vi.fn(), wakeStart: vi.fn() }));
vi.mock("./voice/recorder", async (orig) => ({ ...(await orig<object>()), openMic: h.openMic }));
vi.mock("./voice/wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: h.wakeStart, stop: vi.fn() }) }));
vi.mock("@capacitor/core", async (orig) => {
  const real = await orig<typeof import("@capacitor/core")>();
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true, getPlatform: () => "android" } };
});
vi.mock("@capacitor/app", () => ({ App: { addListener: async () => ({ remove: () => undefined }), getInfo: async () => ({ id: "x" }) } }));
vi.mock("./chat/hintergrund", async (orig) => ({ ...(await orig<object>()), ReadAloud: { start: async () => undefined, stop: async () => undefined, addListener: async () => ({ remove: () => undefined }) } }));
vi.mock("./App", () => ({ default: () => null }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: { notifyAppReady: async () => undefined, addListener: async () => ({ remove: () => undefined }), current: async () => ({ bundle: { version: "x" } }) } }));

const pref = (k: string) => localStorage.getItem(`CapacitorStorage.voice.${k}`);

beforeEach(() => {
  vi.resetModules();
  h.openMic.mockReset().mockRejectedValue(new Error("Test"));
  h.wakeStart.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it.each(["freihand", "wachwort"])("zuletzt %s: nach dem Start manuell, Mikrofon aus und nie geoeffnet", async (modus) => {
  localStorage.setItem("CapacitorStorage.voice.micMode", modus);
  localStorage.setItem("CapacitorStorage.voice.micAus", "0");
  await act(async () => void (await import("./main")));
  expect((await screen.findByTestId("mic-mode-manuell")).getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(screen.getByTestId("mic-status").textContent).toBe("Mikro aus"));
  await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
  expect(h.openMic).not.toHaveBeenCalled();
  expect(h.wakeStart).not.toHaveBeenCalled();

  // Erst seine eigene Wahl schaltet das Mikrofon ein.
  await act(async () => void fireEvent.click(screen.getByTestId(`mic-mode-${modus}`)));
  await waitFor(() => expect(modus === "freihand" ? h.openMic : h.wakeStart).toHaveBeenCalled());
  expect(pref("micAus")).toBe("0");
});
