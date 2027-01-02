/** Nach einem Ja durch Zeit: zehn Minuten "Zurueckholen" (die Frist prueft der Server). */
import React, { useState } from "react";
import type { Reviews } from "./useReviews";

export default function Rueckholen({ reviews, onTipp }: { reviews: Reviews; onTipp?: () => void }) {
  const [fehler, setFehler] = useState("");
  if (!reviews.zurueckholbar.length) return null;
  const zurueck = (id: string, fassung: number) => {
    setFehler("");
    onTipp?.();
    reviews.antworten(id, "zurueck", { fassung }).catch((e) => setFehler(`Nicht zurückgeholt: ${(e as Error)?.message ?? e}`));
  };
  return (
    <div className="rv-rueck">
      {reviews.zurueckholbar.map((k) => (
        <div key={k.id}>
          <span>{k.per_sprache?.aktion === "ja" ? "Per Sprache mit Claude freigegeben" : "Ja durch Zeit"}: {k.art}</span>
          <button type="button" onClick={() => zurueck(k.id, k.fassung ?? 1)}>{k.per_sprache ? "Rückgängig" : "Zurückholen"}</button>
        </div>
      ))}
      {fehler && <div role="alert">{fehler}</div>}
    </div>
  );
}
