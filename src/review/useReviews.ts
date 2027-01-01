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
import { APP_COMMIT } from "../buildInfo";

export const ABRUF_MS = 30_000;

export interface ReviewKarte {
  id: string;
  medium: "bild" | "video";
  status: "offen" | "ja" | "nein";
  art: string;
  ziel: string;
  wann: string;
  text: string;
  /** Nur "zeit_erlaubt" bekommt einen Countdown; alles andere braucht ein ausdrueckliches Ja. */
  einstufung?: string;
  durch_zeit?: boolean;
  rueckholbar?: boolean;
  /** Ab 2: neu vorgelegter Entwurf derselben Karte, dann mit vorher. */
  fassung?: number;
  vorher?: { text: string; grund: string; medium: "bild" | "video" };
}
interface ReviewListe {
  test: boolean;
  gestoppt: boolean;
  karten: ReviewKarte[];
}
export type Aktion = "ja" | "nein" | "spaeter" | "zurueck" | "angehalten" | "kommentar";
export interface Lage {
  status: ReviewKarte["status"];
  gehalten: boolean;
}
export type Medium = { url: string } | { fehler: string };

export interface Reviews {
  offen: ReviewKarte[];
  medien: Record<string, Medium>;
  /** Material der vorigen Fassung, nur bei neu vorgelegten Karten. */
  vorher: Record<string, Medium>;
  test: boolean;
  gestoppt: boolean;
  /** Leer, solange der letzte Abruf gelang. */
  fehler: string;
  neuLaden(): Promise<void>;
  /** Ja durch Zeit, noch in der Rueckholfrist. */
  zurueckholbar: ReviewKarte[];
  /** Karten, bei denen Nein/Kommentar oder Zurueckholen den Countdown angehalten hat. */
  gehalten: ReadonlySet<string>;
  /** Angetipptes Nein oder Kommentar: ueberlebt den App-Neustart und geht an den Server. */
  halten(karte: string): void;
  /** Der Server weiss es schon; nur auf diesem Geraet merken. */
  merkeGehalten(karte: string): void;
  vordergrund(karte: string | null): Promise<Lage>;
  /** Wirft, wenn die Antwort nicht eingetragen wurde. */
  antworten(karte: string, aktion: Aktion, extra?: { grund?: string; medium_geladen?: boolean; durch_zeit?: boolean }): Promise<void>;
}

const meldung = (e: unknown) => String((e as Error)?.message ?? e);
const GEHALTEN = "atw.review.gehalten";
const schluessel = (k: ReviewKarte) => `${k.id}:${k.fassung ?? 1}`;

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
  const halten = useCallback(
    (id: string) => {
      if (!setzeGehalten(id, true)) return;
      // Bestmoeglich: gemerkt ist es schon hier, der Server setzt es zusaetzlich durch.
      void client.reviewAntwort({ karte: id, aktion: "angehalten", medium_geladen: false, grund: "", durch_zeit: false }).catch(() => undefined);
    },
    [client, setzeGehalten],
  );
  const vordergrund = useCallback((karte: string | null) => client.reviewVordergrund<Lage>(karte), [client]);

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
      if (!s.user || !s.password) throw new Error("nicht angemeldet, Zugangsdaten unter Einstellungen eintragen");
      cfg.current = { baseUrl: s.baseUrl, user: s.user, password: s.password };
      const neu = await client.reviewListe<ReviewListe>();
      if (meiner !== lauf.current) return;
      if (!Array.isArray(neu?.karten)) throw new Error("Antwort ohne Kartenliste");
      setListe(neu);
      setFehler("");
      neu.karten.filter((k) => k.status === "offen").forEach(ladeMedium);
    } catch (e) {
      if (meiner === lauf.current) setFehler(meldung(e));
    }
  }, [client, ladeMedium]);

  useEffect(() => {
    const abrufen = () => {
      if (document.visibilityState !== "hidden") void neuLaden();
    };
    abrufen();
    const iv = window.setInterval(abrufen, ABRUF_MS);
    document.addEventListener("visibilitychange", abrufen);
    const angelegt = urls.current;
    return () => {
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", abrufen);
      angelegt.forEach((u) => URL.revokeObjectURL(u));
      angelegt.clear();
    };
  }, [neuLaden]);

  const antworten = useCallback<Reviews["antworten"]>(
    async (karte, aktion, extra = {}) => {
      const durch_zeit = extra.durch_zeit === true;
      try {
        await client.reviewAntwort({ karte, aktion, medium_geladen: extra.medium_geladen === true, grund: extra.grund ?? "", durch_zeit });
      } catch (e) {
        void neuLaden(); // vielleicht ist die Karte inzwischen anders entschieden
        throw e;
      }
      if (aktion !== "ja" && aktion !== "nein" && aktion !== "zurueck") return;
      lauf.current++; // ein laufender Abruf kennt die Antwort noch nicht
      const neu: Partial<ReviewKarte> =
        aktion === "zurueck" ? { status: "offen", durch_zeit: false, rueckholbar: false } : { status: aktion, durch_zeit, rueckholbar: aktion === "ja" };
      setListe((l) => ({ ...l, karten: l.karten.map((k) => (k.id === karte ? { ...k, ...neu } : k)) }));
      setzeGehalten(karte, aktion === "zurueck"); // entschieden ist entschieden, zurueckgeholt bleibt angehalten
      if (aktion === "zurueck") void neuLaden();
    },
    [client, neuLaden, setzeGehalten],
  );

  const jeKarte = (anhang: string) =>
    Object.fromEntries(liste.karten.flatMap((k) => (medien[schluessel(k) + anhang] ? [[k.id, medien[schluessel(k) + anhang]]] : [])));

  return {
    offen: liste.karten.filter((k) => k.status === "offen"),
    medien: jeKarte(""),
    vorher: jeKarte(":vorher"),
    test: liste.test,
    gestoppt: liste.gestoppt,
    fehler,
    neuLaden,
    antworten,
    zurueckholbar: liste.karten.filter((k) => k.status === "ja" && k.durch_zeit && k.rueckholbar),
    gehalten,
    halten,
    merkeGehalten,
    vordergrund,
  };
}
