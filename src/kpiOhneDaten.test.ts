/**
 * GH#5348: Die KPI-Leiste nannte alle Agenten "below threshold", weil App.tsx
 * fehlende Commitzahlen als 0 einsetzte -- die API liefert gar keine.
 * Ohne Daten keine Leiste.
 */
import { describe, it, expect } from "vitest";
import { kpiEingabe } from "./useKpiAlert";
import type { AgentInfo } from "./api";

const basis = (name: string): AgentInfo => ({
  name, server: "netcup1", state: "ACTIVE", technical_state: "working", role: "hod",
});

describe("GH#5348 kpiEingabe", () => {
  it("API ohne Commitzahlen -> null (keine KPI-Leiste)", () => {
    expect(kpiEingabe([basis("ICT"), basis("CEO")])).toBeNull();
  });

  it("API mit Commitzahlen -> Liste, fehlende zaehlen als 0", () => {
    const mit = { ...basis("ICT"), commits: 4 } as AgentInfo;
    const r = kpiEingabe([mit, basis("CEO")]);
    expect(r?.map((a) => [a.name, a.commits])).toEqual([["ICT", 4], ["CEO", 0]]);
  });
});
