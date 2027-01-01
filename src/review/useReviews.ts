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
}
interface ReviewListe {
  test: boolean;
  gestoppt: boolean;
  karten: ReviewKarte[];
}
export type Aktion = "ja" | "nein" | "spaeter" | "zurueck";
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
  halten(karte: string): void;
  /** Wirft, wenn die Antwort nicht eingetragen wurde. */
  antworten(karte: string, aktion: Aktion, extra?: { grund?: string; medium_geladen?: boolean; durch_zeit?: boolean }): Promise<void>;
}

const meldung = (e: unknown) => String((e as Error)?.message ?? e);

export function useReviews(): Reviews {
  const cfg = useRef<SpracheConfig>({ baseUrl: "", user: "", password: "" });
  const [client] = useState(() => createSpracheClient(() => cfg.current, fetch, { build: APP_COMMIT }));
  const [liste, setListe] = useState<ReviewListe>({ test: false, gestoppt: false, karten: [] });
  const [medien, setMedien] = useState<Record<string, Medium>>({});
  const [fehler, setFehler] = useState("");
  const urls = useRef(new Map<string, string>());
  const holt = useRef(new Set<string>());
  const lauf = useRef(0);
  const [gehalten, setGehalten] = useState<ReadonlySet<string>>(() => new Set());
  const halten = useCallback((id: string) => setGehalten((s) => (s.has(id) ? s : new Set([...s, id]))), []);

  const ladeMedium = useCallback(
    async (id: string) => {
      if (urls.current.has(id) || holt.current.has(id)) return;
      holt.current.add(id);
      try {
        const url = URL.createObjectURL(await client.reviewMedium(id));
        urls.current.set(id, url);
        setMedien((m) => ({ ...m, [id]: { url } }));
      } catch (e) {
        setMedien((m) => ({ ...m, [id]: { fehler: meldung(e) } }));
      } finally {
        holt.current.delete(id);
      }
    },
    [client],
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
      neu.karten.filter((k) => k.status === "offen").forEach((k) => void ladeMedium(k.id));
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
      await client.reviewAntwort({ karte, aktion, medium_geladen: extra.medium_geladen === true, grund: extra.grund ?? "", durch_zeit });
      if (aktion === "spaeter") return;
      lauf.current++; // ein laufender Abruf kennt die Antwort noch nicht
      const neu: Partial<ReviewKarte> =
        aktion === "zurueck" ? { status: "offen", durch_zeit: false, rueckholbar: false } : { status: aktion, durch_zeit, rueckholbar: aktion === "ja" };
      setListe((l) => ({ ...l, karten: l.karten.map((k) => (k.id === karte ? { ...k, ...neu } : k)) }));
      if (aktion === "zurueck") {
        halten(karte);
        void ladeMedium(karte);
      }
    },
    [client, halten, ladeMedium],
  );

  return {
    offen: liste.karten.filter((k) => k.status === "offen"),
    medien,
    test: liste.test,
    gestoppt: liste.gestoppt,
    fehler,
    neuLaden,
    antworten,
    zurueckholbar: liste.karten.filter((k) => k.status === "ja" && k.durch_zeit && k.rueckholbar),
    gehalten,
    halten,
  };
}
