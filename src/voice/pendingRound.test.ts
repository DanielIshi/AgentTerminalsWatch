/**
 * Tests für pendingRound.ts — Persist+Retry über OTA-Reloads.
 */
import { describe, it, expect } from "vitest";
import {
  savePendingRound,
  updatePendingRoundText,
  clearPendingRound,
  checkPendingRound,
  PENDING_MAX_AGE_MS,
  type PendingRoundStore,
} from "./pendingRound";

function memStore(): PendingRoundStore & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    async get({ key }) { return { value: data[key] ?? null }; },
    async set({ key, value }) { data[key] = value; },
    async remove({ key }) { delete data[key]; },
  };
}

describe("savePendingRound / checkPendingRound", () => {
  it("gespeicherte Runde ohne Text → wird verworfen (kein Text, kein Retry möglich)", async () => {
    const s = memStore();
    await savePendingRound(s, { key: "k1", startedAt: Date.now() });
    const r = await checkPendingRound(s);
    expect(r).toBeNull(); // kein text → null
  });

  it("Runde mit Text, jung → wird zurückgegeben", async () => {
    const s = memStore();
    const startedAt = Date.now();
    await savePendingRound(s, { key: "k2", startedAt });
    await updatePendingRoundText(s, "plus Primer");
    const r = await checkPendingRound(s);
    expect(r).not.toBeNull();
    expect(r!.key).toBe("k2");
    expect(r!.text).toBe("plus Primer");
    expect(r!.startedAt).toBe(startedAt);
  });

  it("Runde älter als MAX_AGE_MS → wird verworfen und gelöscht", async () => {
    const s = memStore();
    const alter = Date.now() - PENDING_MAX_AGE_MS - 1;
    await savePendingRound(s, { key: "k3", text: "etwas", startedAt: alter });
    const r = await checkPendingRound(s);
    expect(r).toBeNull();
    // Eintrag muss gelöscht sein
    const { value } = await s.get({ key: "voice.pendingRound" });
    expect(value).toBeNull();
  });

  it("clearPendingRound entfernt den Eintrag", async () => {
    const s = memStore();
    await savePendingRound(s, { key: "k4", text: "text", startedAt: Date.now() });
    await clearPendingRound(s);
    const r = await checkPendingRound(s);
    expect(r).toBeNull();
  });

  it("updatePendingRoundText tut nichts, wenn kein Eintrag vorhanden", async () => {
    const s = memStore();
    await updatePendingRoundText(s, "text"); // kein Absturz
    const r = await checkPendingRound(s);
    expect(r).toBeNull();
  });

  it("checkPendingRound ist idempotent: zweimal aufrufen gibt dieselbe Runde", async () => {
    const s = memStore();
    await savePendingRound(s, { key: "k5", text: "doppelt", startedAt: Date.now() });
    const r1 = await checkPendingRound(s);
    const r2 = await checkPendingRound(s);
    expect(r1?.key).toBe("k5");
    expect(r2?.key).toBe("k5");
  });

  it("korrupter JSON-Wert → gibt null zurück", async () => {
    const s = memStore();
    await s.set({ key: "voice.pendingRound", value: "KAPUTT{" });
    const r = await checkPendingRound(s);
    expect(r).toBeNull();
  });
});
