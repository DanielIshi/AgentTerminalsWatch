/** clawd GH#6168: Das Desktop-Symbol startet mit #galerie und oeffnet direkt die Review-Galerie. */
export function istGalerieStart(hash: string): boolean {
  return hash === "#galerie";
}
