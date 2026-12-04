/** OTA-Zustand als ?ota=<zustand> an jeder Anfrage (neben ?b=<commit>), nie als Header. */
import { afterEach, describe, expect, it } from "vitest";
import { createSpracheClient } from "./api";
import { laufzeit } from "../buildInfo";

const CFG = { baseUrl: "https://x.ts.net:8443", user: "u", password: "p" };

function aufrufe() {
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ token: "t", text_ein: "", text_aus: "", audio_b64: "", audio_mime: "" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { urls, f: f as unknown as typeof fetch };
}

afterEach(() => {
  laufzeit.ota = "";
});

describe("tag(): ota-Parameter", () => {
  it("haengt ota= an, URL-kodiert, wenn gesetzt", async () => {
    laufzeit.ota = "error:HTTP 500 a&b";
    const { urls, f } = aufrufe();
    await createSpracheClient(() => CFG, f, { build: "40fd031" }).rundlauf(new Blob(["x"]), "CEO");
    expect(urls[0]).toBe("https://x.ts.net:8443/api/auth/login?b=40fd031&ota=error%3AHTTP%20500%20a%26b");
    expect(urls[1]).toContain("agent=CEO&b=40fd031&ota=error%3AHTTP%20500%20a%26b");
  });

  it("laesst ota weg, wenn nichts bekannt ist", async () => {
    const { urls, f } = aufrufe();
    await createSpracheClient(() => CFG, f, { build: "40fd031" }).rundlauf(new Blob(["x"]), "CEO");
    expect(urls[0]).toBe("https://x.ts.net:8443/api/auth/login?b=40fd031");
    expect(urls.some((u) => u.includes("ota="))).toBe(false);
  });
});
