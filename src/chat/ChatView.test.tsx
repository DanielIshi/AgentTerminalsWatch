// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatView, { type ChatClient } from "./ChatView";

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ROWS = [
  { zeit: "2026-11-29T00:45:10.284Z", von: "daniel", text: "Wie ist der Stand?", kanal: "telegram" },
  { zeit: "2026-11-29T00:45:40.000Z", von: "ceo", text: "Alles im Plan.", kanal: "app" },
];

function client(over: Partial<ChatClient> = {}): ChatClient {
  return {
    verlauf: vi.fn(async () => ROWS),
    agentText: vi.fn(async () => ({ antwort: "Verstanden." })),
    ...over,
  };
}

async function mount(c: ChatClient) {
  render(<ChatView client={c} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("ChatView Abspielknopf", () => {
  it("jede Agent-Nachricht hat ▶ (Daniels nicht); Klick ruft onPlay mit diesem Text; laufend ■", async () => {
    const onPlay = vi.fn();
    const { rerender } = render(<ChatView client={client()} onPlay={onPlay} playingText="" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const knoepfe = screen.getAllByRole("button", { name: "Nachricht vorlesen" });
    expect(knoepfe).toHaveLength(1);
    fireEvent.click(knoepfe[0]);
    expect(onPlay).toHaveBeenCalledWith("Alles im Plan.");
    rerender(<ChatView client={client()} onPlay={onPlay} playingText="Alles im Plan." />);
    expect(screen.getByRole("button", { name: "Vorlesen stoppen" })).toBeTruthy();
  });
});

describe("ChatView Vorlesen", () => {
  it("die Antwort des Text-Wegs geht an onAntwort (Vorleser)", async () => {
    const onAntwort = vi.fn();
    const c = client();
    render(<ChatView client={c} onAntwort={onAntwort} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.change(screen.getByLabelText("Nachricht"), { target: { value: "Hallo" } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText("Nachricht").closest("form")!);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(onAntwort).toHaveBeenCalledWith("Verstanden.");
  });
});

describe("ChatView", () => {
  it("Daniel rechts, CEO links, je mit Kanal-Kennzeichnung App oder Telegram", async () => {
    await mount(client());
    const du = screen.getByText("Wie ist der Stand?").closest("[data-von]") as HTMLElement;
    const ceo = screen.getByText("Alles im Plan.").closest("[data-von]") as HTMLElement;
    expect(du.getAttribute("data-seite")).toBe("rechts");
    expect(ceo.getAttribute("data-seite")).toBe("links");
    expect(du.textContent).toContain("Telegram");
    expect(ceo.textContent).toContain("App");
  });

  it("pollt alle 3 s mit seit = Zeit des letzten Eintrags", async () => {
    const verlauf = vi.fn(async () => ROWS);
    await mount(client({ verlauf }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(verlauf).toHaveBeenNthCalledWith(1, undefined);
    expect(verlauf).toHaveBeenNthCalledWith(2, "2026-11-29T00:45:40.000Z");
  });

  it("Senden: eigene Nachricht erscheint sofort rechts (App), Antwort links, Eingabe leer", async () => {
    const agentText = vi.fn(async () => ({ antwort: "Verstanden." }));
    await mount(client({ agentText, verlauf: vi.fn(async () => []) }));
    const input = screen.getByLabelText("Nachricht") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bitte Status" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Senden" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(agentText).toHaveBeenCalledWith("Bitte Status", "CEO");
    expect(screen.getByText("Bitte Status").closest("[data-von]")!.getAttribute("data-seite")).toBe("rechts");
    expect(screen.getByText("Verstanden.").closest("[data-von]")!.getAttribute("data-seite")).toBe("links");
    expect(input.value).toBe("");
  });

  it("leere Eingabe: Senden ist ausgegraut", async () => {
    await mount(client());
    expect((screen.getByRole("button", { name: "Senden" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Verlauf-Endpunkt fehlt (404): ruhiger Hinweis, kein Absturz", async () => {
    await mount(client({ verlauf: vi.fn(async () => { throw Object.assign(new Error("nicht da"), { status: 404 }); }) }));
    expect(screen.getByText(/Verlauf noch nicht/)).toBeTruthy();
  });

  it("Text-Weg antwortet 404: Eingabe wird ausgegraut mit Hinweis", async () => {
    const agentText = vi.fn(async () => { throw Object.assign(new Error("nicht da"), { status: 404 }); });
    await mount(client({ agentText, verlauf: vi.fn(async () => []) }));
    fireEvent.change(screen.getByLabelText("Nachricht"), { target: { value: "x" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Senden" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect((screen.getByLabelText("Nachricht") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Text-Weg/)).toBeTruthy();
  });

  it("anderer Fehler beim Senden: Fehlertext sichtbar, Eingabe bleibt nutzbar", async () => {
    const agentText = vi.fn(async () => { throw new Error("Sprachdienst 500: kaputt"); });
    await mount(client({ agentText, verlauf: vi.fn(async () => []) }));
    fireEvent.change(screen.getByLabelText("Nachricht"), { target: { value: "x" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Senden" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/kaputt/)).toBeTruthy();
    expect((screen.getByLabelText("Nachricht") as HTMLInputElement).disabled).toBe(false);
  });
});
