/**
 * Chat-Ansicht: spiegelt das CEO-Gespraech als Text. Daniel rechts, CEO links, je mit Kanal
 * (App oder Telegram). Verlauf per GET /api/verlauf?seit=<zeit> alle 3 s (SPRACHE, API.md);
 * Eingabe geht an den Text-Weg POST /api/agent.
 */
import React, { useEffect, useRef, useState } from "react";
import { istDaniel, normKanal, toMs } from "./verlauf";
import { useCeoFeed, useSpracheClient, type CeoFeed, type ChatClient } from "./useCeoFeed";
import PlayButton from "./PlayButton";
import "./chat.css";

export type { ChatClient };

const DEFAULT_AGENT = "CEO";

function hhmm(z: number | string): string {
  const t = toMs(z);
  if (!t) return "";
  return new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

export default function ChatView({
  client: injected,
  feed,
  agent = DEFAULT_AGENT,
  onAntwort,
  onPlay,
  playingText,
}: {
  client?: ChatClient | null;
  /** Gemeinsamer Verlauf aus dem Root (der laeuft auch bei geschlossener Ansicht). Ohne: eigener. */
  feed?: CeoFeed;
  /** Mit wem gesprochen wird (spaeter pro Nutzer waehlbar); Vorgabe CEO. */
  agent?: string;
  /** Antwort des Text-Wegs (zum Vorlesen). */
  onAntwort?: (text: string) => void;
  /** Haendliches Vorlesen einer Nachricht (Knopf) und der Text, der gerade laeuft. */
  onPlay?: (text: string) => void;
  playingText?: string;
}) {
  const dflt = useSpracheClient();
  const client = injected ?? dflt;
  const own = useCeoFeed(feed ? null : client);
  const { items, status, addLocal } = feed ?? own;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [textWegFehlt, setTextWegFehlt] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [items.length]);

  const senden = async () => {
    const t = text.trim();
    if (!t || !client || sending) return;
    setSending(true);
    setError("");
    setText("");
    addLocal({ zeit: new Date().toISOString(), von: "daniel", text: t, kanal: "app", lokal: true });
    try {
      const r = await client.agentText(t, agent);
      if (r.antwort) onAntwort?.(r.antwort);
      if (r.antwort) addLocal({ zeit: new Date().toISOString(), von: agent.toLowerCase(), text: r.antwort, kanal: "app", lokal: true });
    } catch (e) {
      if ((e as { status?: number })?.status === 404) setTextWegFehlt(true);
      else setError(String((e as Error)?.message ?? e));
    }
    setSending(false);
  };

  return (
    <div className="chat">
      <div className="chat-list" ref={listRef} role="log" aria-label="Verlauf">
        {!client && <p className="chat-note">Zugangsdaten fehlen. Bitte in den Optionen eintragen.</p>}
        {status === "fehlt" && <p className="chat-note">Der Server kennt den Verlauf noch nicht.</p>}
        {status === "fehler" && <p className="chat-note chat-warn">Verbindung unterbrochen, ich versuche es weiter.</p>}
        {client && status === "ok" && !items.length && <p className="chat-note">Noch keine Nachrichten.</p>}
        {items.map((e, i) => (
          <div key={`${toMs(e.zeit)}-${i}`} className="chat-row" data-von={e.von} data-seite={istDaniel(e.von) ? "rechts" : "links"} data-lokal={e.lokal ? "1" : undefined}>
            <div className="chat-bubble">{e.text}</div>
            <div className="chat-meta">
              {normKanal(e.kanal) && <span className="chat-kanal" data-kanal={normKanal(e.kanal)}>{normKanal(e.kanal)}</span>}
              <span>{istDaniel(e.von) ? "Du" : e.von.toUpperCase() || "CEO"}</span>
              <span>{hhmm(e.zeit)}</span>
              {!istDaniel(e.von) && <PlayButton text={e.text} playingText={playingText} onPlay={onPlay} />}
            </div>
          </div>
        ))}
      </div>
      {error && <div className="chat-err">{error}</div>}
      {textWegFehlt && <div className="chat-note">Der Text-Weg zum CEO ist auf dem Server nicht verfügbar.</div>}
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void senden();
        }}
      >
        <input
          aria-label="Nachricht"
          value={text}
          placeholder={`Nachricht an ${agent === "CEO" ? "den CEO" : agent}`}
          disabled={!client || textWegFehlt}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
        />
        <button type="submit" disabled={!client || textWegFehlt || sending || !text.trim()}>Senden</button>
      </form>
    </div>
  );
}
