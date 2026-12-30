import { describe, expect, it, vi } from "vitest";
import { Frames, Superseded } from "../src/server/frames.ts";

const source = { url: "http://jellyfin/video", headers: {} };

const setUp = () => {
  const finish: (() => void)[] = [];
  const cut = vi.fn((_: unknown, atMs: number) => new Promise<Buffer>((done) => finish.push(() => done(Buffer.from(String(atMs))))));
  const media = vi.fn(async () => ({ source, audioTrack: 0 }));
  return { cut, media, finish, frames: new Frames({ media }, cut) };
};
const settle = () => new Promise((done) => setTimeout(done));

describe("scene frames", () => {
  it("cuts a moment once, and asks for the file once", async () => {
    const { frames, cut, media, finish } = setUp();
    const first = frames.get("i", "m", 1_100);
    const same = frames.get("i", "m", 900);
    await settle();
    finish[0]!();
    expect([String(await first), String(await same)]).toEqual(["1000", "1000"]);
    const later = frames.get("i", "m", 5_000);
    await settle();
    finish[1]!();
    await later;
    expect(cut).toHaveBeenCalledTimes(2);
    expect(media).toHaveBeenCalledTimes(1);
  });

  it("runs one at a time, and only the newest waits", async () => {
    const { frames, cut, finish } = setUp();
    const first = frames.get("i", "m", 1_000);
    const skipped = frames.get("i", "m", 2_000);
    const refused = expect(skipped).rejects.toBeInstanceOf(Superseded);
    const newest = frames.get("i", "m", 3_000);
    await settle();
    expect(cut).toHaveBeenCalledTimes(1);
    await refused;
    finish[0]!();
    await first;
    await settle();
    finish[1]!();
    expect(String(await newest)).toBe("3000");
  });
});
