import { describe, expect, it } from "vitest";
import type { Player } from "../src/shared/protocol.ts";
import { toFollow } from "../web/follow.ts";

const player = (id: string) => ({ id }) as Player;
const tv = player("tv");
const tablet = player("tablet");

describe("which player is followed", () => {
  it("takes the only one playing when that is allowed", () => {
    expect(toFollow([tv], null, true)).toBe(tv);
  });

  it("waits to be asked when it isn't", () => {
    expect(toFollow([tv], null, false)).toBeNull();
  });

  it("stays with the one picked", () => {
    expect(toFollow([tv, tablet], "tablet", false)).toBe(tablet);
  });

  it("does not move to another when the picked one stops", () => {
    expect(toFollow([tv], "tablet", false)).toBeNull();
  });

  it("asks when several are playing", () => {
    expect(toFollow([tv, tablet], null, true)).toBeNull();
  });
});
