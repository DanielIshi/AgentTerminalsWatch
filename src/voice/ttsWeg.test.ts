import { describe, it, expect, beforeEach } from "vitest";
import { waehleTtsWeg, getOfflineTtsAvailable, resetOfflineTtsCache } from "./ttsWeg";

describe("waehleTtsWeg", () => {
  beforeEach(() => resetOfflineTtsCache());

  it('online, no TTS error -> "server"', async () => {
    expect(await waehleTtsWeg({ online: true, serverTtsFehler: false, offlineVerfuegbar: true }))
      .toBe("server");
  });

  it('online, TTS error, offline available -> "offline"', async () => {
    expect(await waehleTtsWeg({ online: true, serverTtsFehler: true, offlineVerfuegbar: true }))
      .toBe("offline");
  });

  it('offline (no network), offline available -> "offline"', async () => {
    expect(await waehleTtsWeg({ online: false, serverTtsFehler: false, offlineVerfuegbar: true }))
      .toBe("offline");
  });

  it('offline, plugin not available -> "stumm"', async () => {
    expect(await waehleTtsWeg({ online: false, serverTtsFehler: false, offlineVerfuegbar: false }))
      .toBe("stumm");
  });
});

describe("getOfflineTtsAvailable", () => {
  beforeEach(() => resetOfflineTtsCache());

  it("caches the result", async () => {
    let callCount = 0;
    const fn = async () => { callCount++; return true; };
    const a = await getOfflineTtsAvailable(fn);
    const b = await getOfflineTtsAvailable(fn);
    expect(a).toBe(true);
    expect(b).toBe(true);
    expect(callCount).toBe(1);
  });

  it("returns false on error", async () => {
    const fn = async () => { throw new Error("no plugin"); };
    expect(await getOfflineTtsAvailable(fn)).toBe(false);
  });
});
