/** Abspielknopf an einer Agent-Nachricht: ▶ liest genau diese Nachricht vor, ■ stoppt (Daniel 02.12.: "haendlich triggern"). */
import React from "react";

export default function PlayButton({
  text,
  playingText = "",
  onPlay,
  label = "Nachricht vorlesen",
}: {
  text: string;
  playingText?: string;
  onPlay?: (text: string) => void;
  label?: string;
}) {
  if (!onPlay) return null;
  const playing = !!playingText && playingText === text;
  return (
    <button
      type="button"
      className="play-btn"
      data-playing={playing ? "1" : undefined}
      aria-label={playing ? "Vorlesen stoppen" : label}
      title={playing ? "Stopp" : "Vorlesen"}
      onClick={() => onPlay(text)}
    >
      {playing ? "■" : "▶"}
    </button>
  );
}
