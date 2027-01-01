/** Neu vorgelegter Entwurf (Spec G8): vorher und nachher nebeneinander, mit dem Grund. */
import React from "react";
import type { Medium, ReviewKarte } from "./useReviews";

interface VergleichProps {
  vorher: NonNullable<ReviewKarte["vorher"]>;
  material?: Medium;
  text: string;
  /** Das Element der neuen Fassung; es meldet auch "geladen". */
  neu: React.ReactNode;
}

export default function Vergleich({ vorher, material, text, neu }: VergleichProps) {
  const url = material && "url" in material ? material.url : undefined;
  return (
    <div className="rm-vergleich">
      <div className="rm-grund-alt">Neuer Entwurf. Dein Nein war: {vorher.grund}</div>
      <div className="rm-spalten">
        <figure aria-label="Vorher">
          <figcaption>Vorher</figcaption>
          <div className="rm-bild">
            {!url ? (
              <span>{material ? "nicht ladbar" : "Lädt …"}</span>
            ) : vorher.medium === "video" ? (
              <video src={`${url}#t=0.1`} muted playsInline preload="metadata" />
            ) : (
              <img src={url} alt="Bild der vorigen Fassung" />
            )}
          </div>
          <p>{vorher.text}</p>
        </figure>
        <figure aria-label="Neu">
          <figcaption>Neu</figcaption>
          <div className="rm-bild">{neu}</div>
          <p>{text}</p>
        </figure>
      </div>
    </div>
  );
}
