/**
 * ATW#12 (lange Rede): /api/stt liefert stille_am_ende_s, tonlaenge_s, sprache_s -- bei 200 im JSON,
 * bei 422 neben "detail". Felder koennen fehlen (VAD aus, alter Server): dann gibt es keine, nie geratene.
 */
import { createSpracheClient, SpracheError } from "./api";

const CFG = { baseUrl: "https://x.ts.net:8443/", user: "u", password: "geheim" };
const resp = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const clientMit = (stt: () => Response) =>
  createSpracheClient(
    () => CFG,
    (async (url: string) => (url.endsWith("/api/auth/login") ? resp(200, { token: "t" }) : stt())) as unknown as typeof fetch,
  );

describe("stt: Messfelder des Dienstes", () => {
  it("200: die drei Felder kommen mit dem Text zurueck", async () => {
    const c = clientMit(() => resp(200, { text: "hallo", dauer_stt_s: 1.2, stille_am_ende_s: 3.4, tonlaenge_s: 61.5, sprache_s: 50 }));
    const r = await c.stt(new Blob(["x"]));
    expect(r).toMatchObject({ text: "hallo", stille_am_ende_s: 3.4, tonlaenge_s: 61.5, sprache_s: 50 });
  });

  it("200 ohne Felder (alter Server): keine Felder, kein Raten", async () => {
    const r = await clientMit(() => resp(200, { text: "hallo" })).stt(new Blob(["x"]));
    expect(r.stille_am_ende_s).toBeUndefined();
    expect(r.tonlaenge_s).toBeUndefined();
  });

  it("422 mit Feldern: der Fehler traegt sie, die Meldung bleibt der detail-Text", async () => {
    const c = clientMit(() => resp(422, { detail: "keine Sprache erkannt", stille_am_ende_s: 12, tonlaenge_s: 12, sprache_s: 0 }));
    const e = (await c.stt(new Blob(["x"])).catch((x) => x)) as SpracheError;
    expect(e).toBeInstanceOf(SpracheError);
    expect(e.status).toBe(422);
    expect(e.message).toContain("keine Sprache erkannt");
    expect(e.messung).toEqual({ stille_am_ende_s: 12, tonlaenge_s: 12, sprache_s: 0 });
  });

  it("422 ohne Felder oder mit unbrauchbaren Feldern: keine Messung", async () => {
    for (const body of [{ detail: "x" }, { detail: "x", stille_am_ende_s: "viel", tonlaenge_s: 1, sprache_s: 0 }, { detail: "x", stille_am_ende_s: 1 }]) {
      const e = (await clientMit(() => resp(422, body)).stt(new Blob(["x"])).catch((x) => x)) as SpracheError;
      expect(e.messung).toBeUndefined();
    }
  });
});
