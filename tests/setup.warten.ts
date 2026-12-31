import { beforeAll } from "vitest";

// waitFor/findBy warten standardmaessig nur 1 s. Unter Last (netcup1, Load > 20, release.sh) reicht das
// nicht: drei Auslieferungen brachen am 31.12./01.01. mit jedes Mal anderen roten Tests ab.
// Nur die Geduld beim WARTEN waechst; echte Zeitvorgaben ("stoppt in unter 1 s") stehen in den Tests selbst.
beforeAll(async () => {
  if (typeof document === "undefined") return;
  const { configure } = await import("@testing-library/react");
  configure({ asyncUtilTimeout: 8000 });
});
