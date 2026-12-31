// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { storeUri } from "@/lib/owned-library";

describe("storeUri", () => {
  const game = { title: "x", playtimeMinutes: 0 };

  it("targets the store client and escapes the id", () => {
    expect(storeUri({ ...game, source: "steam", externalId: "440" })).toBe("steam://run/440");
    expect(storeUri({ ...game, source: "epic", externalId: "a b?" })).toBe(
      "com.epicgames.launcher://apps/a%20b%3F?action=launch",
    );
  });
});
