/**
 * Offene Reviews (clawd GH#5959). Quelle ist SPRACHE /api/atw/reviews; was dahinter haengt
 * (heute: die Galerie-Testfassung), stellt der Server ein. Ein Ausfall ist ein sichtbarer Fehler,
 * nie "nichts offen". Beantwortet wird nur ueber antworten(): auf einen Tipp hin oder, im
 * Auto-Review, durch den Countdown der grossen Karte.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Preferences } from "@capacitor/preferences";
import { createSpracheClient, type SpracheConfig } from "../voice/api";
import { loadSettings } from "../voice/settings";
import { base64ToBlob } from "../voice/recorder";
import { APP_COMMIT } from "../buildInfo";

/** clawd #7520: so lange wartet die App auf die Bestaetigung einer Anmerkung, dann geht sie trotzdem weiter. */
const BESTAETIGT_MS = 8000;

/** clawd #7577: so lange steht "Per Sprache mit Claude ..." da. */
export const SPRACH_HINWEIS_MS = 6_000;
export const ABRUF_MS = 30_000;

export interface ReviewKarte {
  id: string;
  /** "text": viele Seiten zum Lesen und Vorlesen (Textseiten). */
  medium: "bild" | "video" | "text";
  status: "offen" | "ja" | "nein" | "angemerkt"; // angemerkt: wartet auf neue Fassung (clawd #7532)
  art: string;
  ziel: string;
  wann: string;
  text: string;
  /** Nur "zeit_erlaubt" bekommt einen Countdown; alles andere braucht ein ausdrueckliches Ja. */
  einstufung?: string;
  anmerkungen?: Anmerkung[];
  durch_zeit?: boolean;
  rueckholbar?: boolean;
  /** clawd #7577: Daniel hat es Claude gesagt, nicht getippt. */
  per_sprache?: PerSprache | null;
  /** Ab 2: neu vorgelegter Entwurf derselben Karte, dann mit vorher. */
  fassung?: number;
  vorher?: { text: string; grund: string; medium: ReviewKarte["medium"] };
}
interface ReviewListe {
  test: boolean;
  gestoppt: boolean;
  karten: ReviewKarte[];
}
export type Aktion = "ja" | "nein" | "spaeter" | "zurueck" | "angehalten" | "kommentar";
export interface PerSprache {
  aktion: "ja" | "nein" | "anmerkung";
  um: string;
}
export interface Lage {
  status: ReviewKarte["status"];
  gehalten: boolean;
  per_sprache?: PerSprache;
}
export interface SprachHinweis extends PerSprache {
  karte: string;
}
export type Medium = { url: string } | { fehler: string };

export interface Reviews {
  offen: ReviewKarte[];
  medien: Record<string, Medium>;
  test: boolean;
  gestoppt: boolean;
  /** Leer, solange der letzte Abruf gelang. */
  fehler: string;
  neuLaden(): Promise<void>;
  /** Ja durch Zeit, noch in der Rueckholfrist. */
  zurueckholbar: ReviewKarte[];
  /** Karten, bei denen Nein/Kommentar oder Zurueckholen den Countdown angehalten hat. */
  gehalten: ReadonlySet<string>;
  /** Angetipptes Nein oder Kommentar: ueberlebt den App-Neustart und geht (auch spaeter) an den Server. */
  halten(karte: string, fassung: number): void;
  /** Anmerkung: gilt sofort, geht (auch spaeter) an den Server, entscheidet nichts. */
  /** true, sobald der Server die Anmerkung hat (clawd #7520); false nach BESTAETIGT_MS, sie bleibt zum Nachsenden. */
  anmerken(karte: string, fassung: number, text: string): Promise<boolean>;
  anmerkungen(karte: ReviewKarte): Anmerkung[];
  /** Diktat ueber den Sprachweg der App (POST /api/stt). */
  erkenne(ton: Blob): Promise<string>;
  /** Vorlesen ueber den Sprachweg der App (POST /api/tts). */
  lies(text: string): Promise<ArrayBuffer>;
  /** Der Server weiss es schon; nur auf diesem Geraet merken. */
  merkeGehalten(karte: string): void;
  /** clawd #7577: zuletzt per Sprache entschieden, fuer den Hinweis (verschwindet nach HINWEIS_MS). */
  sprachHinweis: SprachHinweis | null;
  meldeSprache(karte: string, p: PerSprache): void;
  vordergrund(karte: string | null, fassung?: number): Promise<Lage>;
  /** Material genau dieser Fassung, auch wenn es inzwischen eine neuere gibt. */
  material(karte: ReviewKarte, vorher?: boolean): Medium | undefined;
  /** Wirft, wenn die Antwort nicht eingetragen wurde. */
  /** false: ein Nein ist noch nicht angekommen, die App sendet es von selbst nach (clawd #7505). */
  antworten(karte: string, aktion: Aktion, extra: { fassung: number; grund?: string; medium_geladen?: boolean; durch_zeit?: boolean }): Promise<boolean | void>;
}

const meldung = (e: unknown) => String((e as Error)?.message ?? e);
const GEHALTEN = "atw.review.gehalten";
const NACHSENDEN = "atw.review.nachsenden";
const GERAET = "atw.review.geraet";
const schluessel = (k: ReviewKarte) => `${k.id}:${k.fassung ?? 1}`;

export interface Anmerkung {
  von: "daniel" | "antwort";
  text: string;
  zeit: string;
  kennung: string;
  /** Nur auf diesem Geraet: noch unterwegs oder vom Server abgewiesen. */
  stand?: "wartet" | "abgewiesen";
}

/** Ohne kennung ein "angehalten", mit kennung eine Anmerkung. */
interface Wartend {
  karte: string;
  fassung: number;
  grund?: string;
  kennung?: string;
  verfasst?: string;
  abgewiesen?: boolean;
  /** clawd #7505: ein Nein, das beim Tippen nicht ankam; grund ist sein Grund. */
  nein?: boolean;
  /** Nach einer Absage einmal bei einem spaeteren Start neu versucht (der Server kann es inzwischen annehmen). */
  erneut?: boolean;
}

const gleich = (a: Wartend, b: Wartend) => a.karte === b.karte && a.fassung === b.fassung && a.kennung === b.kennung;

function wartende(): Wartend[] {
  try {
    return JSON.parse(localStorage.getItem(NACHSENDEN) ?? "[]") as Wartend[];
  } catch {
    return [];
  }
}

/** Zufaellige Kennung dieser Installation: trennt den Verlauf der grossen Karte je Geraet. */
function geraeteKennung(): string {
  let id = localStorage.getItem(GERAET);
  if (!id) {
    id = `atw-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(GERAET, id);
  }
  return id;
}

function gespeicherteGehaltene(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(GEHALTEN) ?? "[]") as string[]);
  } catch {
    return new Set(); // unlesbar: der Server kennt die angehaltenen Karten auch
  }
}

export function useReviews(): Reviews {
  const cfg = useRef<SpracheConfig>({ baseUrl: "", user: "", password: "" });
  const [client] = useState(() => createSpracheClient(() => cfg.current, fetch, { build: APP_COMMIT }));
  const [liste, setListe] = useState<ReviewListe>({ test: false, gestoppt: false, karten: [] });
  const [medien, setMedien] = useState<Record<string, Medium>>({});
  const [fehler, setFehler] = useState("");
  const urls = useRef(new Map<string, string>());
  const holt = useRef(new Set<string>());
  const lauf = useRef(0);
  const gehaltenRef = useRef(gespeicherteGehaltene());
  const [gehalten, setGehalten] = useState<ReadonlySet<string>>(() => new Set(gehaltenRef.current));
  /** true, wenn sich etwas geaendert hat. Sofort gespeichert, nicht erst beim naechsten Rendern. */
  const setzeGehalten = useCallback((id: string, an: boolean) => {
    if (gehaltenRef.current.has(id) === an) return false;
    if (an) gehaltenRef.current.add(id);
    else gehaltenRef.current.delete(id);
    localStorage.setItem(GEHALTEN, JSON.stringify([...gehaltenRef.current]));
    setGehalten(new Set(gehaltenRef.current));
    return true;
  }, []);
  const merkeGehalten = useCallback((id: string) => void setzeGehalten(id, true), [setzeGehalten]);
  const [sprachHinweis, setSprachHinweis] = useState<SprachHinweis | null>(null);
  const gemeldetSprache = useRef("");
  const meldeSprache = useCallback((karte: string, p: PerSprache) => {
    const schluessel = `${karte}|${p.aktion}|${p.um}`;
    if (gemeldetSprache.current === schluessel) return;
    gemeldetSprache.current = schluessel;
    setSprachHinweis({ karte, ...p });
    window.setTimeout(() => setSprachHinweis((h) => (h?.karte === karte && h.um === p.um ? null : h)), SPRACH_HINWEIS_MS);
  }, []);
  const [wartend, setWartend] = useState(wartende);
  const speichere = useCallback((liste: Wartend[]) => {
    localStorage.setItem(NACHSENDEN, JSON.stringify(liste));
    setWartend(liste);
  }, []);
  const neuLadenRef = useRef<() => Promise<void>>(async () => {});
  const sendetNach = useRef(false);
  /** Noch nicht Angekommenes der Reihe nach; ohne Netz bleibt es liegen. */
  const nachsenden = useCallback(async () => {
    if (sendetNach.current) return;
    sendetNach.current = true;
    try {
      for (;;) {
        const w = wartende().find((x) => !x.abgewiesen);
        if (!w) break;
        const { karte, fassung, grund = "", kennung = "", verfasst = "" } = w;
        try {
          const aktion = w.nein ? "nein" : kennung ? "kommentar" : "angehalten";
          await client.reviewAntwort({ karte, fassung, aktion, medium_geladen: false, grund, durch_zeit: false, ...(kennung && !w.nein ? { kennung, verfasst } : {}) });
        } catch (e) {
          if (!/HTTP (400|409|422)/.test(meldung(e))) break; // nur eine endgueltige Absage erledigt es
          if (kennung) {
            speichere(wartende().map((x) => (gleich(x, w) ? { ...x, abgewiesen: true } : x))); // der Text bleibt sichtbar
            continue;
          }
        }
        if (kennung) await neuLadenRef.current(); // erst zeigen, was der Server hat, dann hier loeschen (auch ein Nein)
        speichere(wartende().filter((x) => !gleich(x, w)));
      }
    } finally {
      sendetNach.current = false;
    }
  }, [client, speichere]);
  const halten = useCallback(
    (id: string, fassung: number) => {
      setzeGehalten(id, true); // gilt hier sofort, der Server setzt es zusaetzlich durch
      if (!wartende().some((w) => gleich(w, { karte: id, fassung }))) speichere([...wartende(), { karte: id, fassung }]);
      void nachsenden();
    },
    [nachsenden, setzeGehalten, speichere],
  );
  const anmerken = useCallback(
    (id: string, fassung: number, text: string) => {
      setzeGehalten(id, true);
      const kennung = `${geraeteKennung()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      speichere([...wartende(), { karte: id, fassung, grund: text, kennung, verfasst: new Date().toISOString() }]);
      void nachsenden();
      return (async () => {
        const bis = Date.now() + BESTAETIGT_MS;
        for (;;) {
          const w = wartende().find((x) => x.kennung === kennung);
          if (!w) return true; // angekommen und geloescht
          if (w.abgewiesen || Date.now() > bis) return false;
          await new Promise((f) => window.setTimeout(f, 200));
          void nachsenden();
        }
      })();
    },
    [nachsenden, setzeGehalten, speichere],
  );
  const erkenne = useCallback(async (ton: Blob) => (await client.stt(ton)).text, [client]);
  const lies = useCallback(async (text: string) => {
    const t = await client.tts(text, true);
    return await new Response(base64ToBlob(t.audio_b64, t.audio_mime)).arrayBuffer();
  }, [client]);
  const vordergrund = useCallback(
    (karte: string | null, fassung = 1) => client.reviewVordergrund<Lage>({ karte, fassung, geraet: geraeteKennung() }),
    [client],
  );

  const holeMedium = useCallback(
    async (key: string, id: string, vorher: boolean) => {
      if (urls.current.has(key) || holt.current.has(key)) return;
      holt.current.add(key);
      try {
        const url = URL.createObjectURL(await client.reviewMedium(id, vorher));
        urls.current.set(key, url);
        setMedien((m) => ({ ...m, [key]: { url } }));
      } catch (e) {
        setMedien((m) => ({ ...m, [key]: { fehler: meldung(e) } }));
      } finally {
        holt.current.delete(key);
      }
    },
    [client],
  );
  const ladeMedium = useCallback(
    (k: ReviewKarte) => {
      void holeMedium(schluessel(k), k.id, false);
      if (k.vorher) void holeMedium(`${schluessel(k)}:vorher`, k.id, true);
    },
    [holeMedium],
  );

  const neuLaden = useCallback(async () => {
    const meiner = ++lauf.current; // eine aeltere Antwort ueberschreibt keine neuere
    try {
      const s = await loadSettings(Preferences);
      // clawd GH#6168: ohne gespeicherte Zugangsdaten holt der Client das Token ueber die Web-Anmeldung;
      // scheitert beides, meldet login() "Zugangsdaten fehlen".
      cfg.current = { baseUrl: s.baseUrl, user: s.user, password: s.password };
      void nachsenden();
      const neu = await client.reviewListe<ReviewListe>();
      if (meiner !== lauf.current) return;
      if (!Array.isArray(neu?.karten)) throw new Error("Antwort ohne Kartenliste");
      setListe(neu);
      setFehler("");
      neu.karten.filter((k) => k.status === "offen").forEach(ladeMedium);
    } catch (e) {
      if (meiner === lauf.current) setFehler(meldung(e));
    }
  }, [client, ladeMedium, nachsenden]);
  neuLadenRef.current = neuLaden;

  useEffect(() => {
    // clawd #7505: was der Server frueher abwies (z. B. Karte schon herausgenommen), einmal je Start neu versuchen;
    // er nimmt Nein und Anmerkung inzwischen auch zu herausgenommenen Karten an. Ein zweites Nein bleibt sichtbar liegen.
    const alt = wartende();
    if (alt.some((w) => w.abgewiesen && !w.erneut)) speichere(alt.map((w) => (w.abgewiesen && !w.erneut ? { ...w, abgewiesen: false, erneut: true } : w)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const abrufen = () => {
      if (document.visibilityState !== "hidden") void neuLaden();
    };
    abrufen();
    const iv = window.setInterval(abrufen, ABRUF_MS);
    document.addEventListener("visibilitychange", abrufen);
    window.addEventListener("online", abrufen);
    const angelegt = urls.current;
    return () => {
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", abrufen);
      window.removeEventListener("online", abrufen);
      angelegt.forEach((u) => URL.revokeObjectURL(u));
      angelegt.clear();
    };
  }, [neuLaden]);

  const antworten = useCallback<Reviews["antworten"]>(
    async (karte, aktion, extra) => {
      const durch_zeit = extra.durch_zeit === true;
      try {
        await client.reviewAntwort({ karte, fassung: extra.fassung, aktion, medium_geladen: extra.medium_geladen === true, grund: extra.grund ?? "", durch_zeit });
      } catch (e) {
        void neuLaden(); // vielleicht ist die Karte inzwischen anders entschieden
        // clawd #7505: ein Nein geht nie verloren. Ohne Netz oder bei Serverfehler bleibt es hier und geht von selbst raus.
        if (aktion !== "nein" || /HTTP (400|422)/.test(meldung(e))) throw e;
        const kennung = `nein-${geraeteKennung()}-${Date.now().toString(36)}`;
        speichere([...wartende(), { karte, fassung: extra.fassung, grund: extra.grund ?? "", kennung, verfasst: new Date().toISOString(), nein: true }]);
        setzeGehalten(karte, true);
        void nachsenden();
        return false;
      }
      if (aktion !== "ja" && aktion !== "nein" && aktion !== "zurueck") return;
      // Nein angetippt, waehrend das Zeit-Ja unterwegs war: der Server hat es aufgehoben oder abgelehnt.
      if (durch_zeit && gehaltenRef.current.has(karte)) return void neuLaden();
      lauf.current++; // ein laufender Abruf kennt die Antwort noch nicht
      const neu: Partial<ReviewKarte> =
        aktion === "zurueck" ? { status: "offen", durch_zeit: false, rueckholbar: false } : { status: aktion, durch_zeit, rueckholbar: aktion === "ja" };
      setListe((l) => ({ ...l, karten: l.karten.map((k) => (k.id === karte ? { ...k, ...neu } : k)) }));
      setzeGehalten(karte, aktion === "zurueck"); // entschieden ist entschieden, zurueckgeholt bleibt angehalten
      if (aktion === "zurueck") void neuLaden();
    },
    [client, neuLaden, setzeGehalten, speichere, nachsenden],
  );

  const jeKarte = Object.fromEntries(liste.karten.flatMap((k) => (medien[schluessel(k)] ? [[k.id, medien[schluessel(k)]]] : [])));

  return {
    offen: liste.karten.filter((k) => k.status === "offen"),
    medien: jeKarte,
    test: liste.test,
    gestoppt: liste.gestoppt,
    fehler,
    neuLaden,
    antworten,
    zurueckholbar: liste.karten.filter((k) => k.status === "ja" && (k.durch_zeit || k.per_sprache?.aktion === "ja") && k.rueckholbar),
    sprachHinweis,
    meldeSprache,
    gehalten,
    halten,
    merkeGehalten,
    vordergrund,
    material: (k, vorher) => medien[schluessel(k) + (vorher ? ":vorher" : "")],
    anmerken,
    erkenne,
    lies,
    anmerkungen: (k) => {
      const da = k.anmerkungen ?? [];
      const offen = wartend.filter((w) => w.karte === k.id && w.kennung && !da.some((a) => a.kennung === w.kennung));
      return [...da, ...offen.map((w): Anmerkung => ({ von: "daniel", text: w.grund!, zeit: w.verfasst!, kennung: w.kennung!, stand: w.abgewiesen ? "abgewiesen" : "wartet" }))];
    },
  };
}
