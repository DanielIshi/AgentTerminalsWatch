// @vitest-environment jsdom
/** clawd GH#6159: #fernseher zeigt nur die Karten, ohne den Zusatz startet die App wie immer. */
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./Root", () => ({ default: () => <div data-testid="app" /> }));

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
  location.hash = "";
  localStorage.clear();
});

it("mit #fernseher kommt die Fernseher-Ansicht", async () => {
  location.hash = "#fernseher";
  await act(async () => void (await import("./main")));
  expect(await screen.findByText(/Noch nicht angemeldet/)).toBeTruthy();
  expect(screen.queryByTestId("app")).toBeNull();
});

it("ohne den Zusatz bleibt es die App", async () => {
  await act(async () => void (await import("./main")));
  expect(await screen.findByTestId("app")).toBeTruthy();
});
