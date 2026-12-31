import { describe, expect, it, vi } from "vitest";
import { pronunciation, recordingUrl } from "../src/server/cards/pronunciation.ts";

const answer = (body: string, type = "audio/mpeg", status = 200) =>
  vi.fn(async () => new Response(body, { status, headers: { "Content-Type": type } })) as unknown as typeof fetch;

describe("a recording of the word", () => {
  it("is asked for by word and reading", () => {
    expect(new URL(recordingUrl("渋谷", "しぶや")).searchParams.toString()).toBe(
      new URLSearchParams({ kanji: "渋谷", kana: "しぶや" }).toString(),
    );
    expect(new URL(recordingUrl("ここ", "ここ")).searchParams.has("kanji")).toBe(false);
  });

  it("is kept when it is sound", async () => {
    expect(String(await pronunciation("渋谷", "しぶや", answer("mp3")))).toBe("mp3");
  });

  it("is left out when there is none", async () => {
    expect(await pronunciation("x", "x", answer("<html>", "text/html"))).toBeNull();
    expect(await pronunciation("x", "x", answer("", "audio/mpeg"))).toBeNull();
    expect(await pronunciation("x", "x", answer("no", "audio/mpeg", 500))).toBeNull();
    const offline = vi.fn(async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await pronunciation("x", "x", offline)).toBeNull();
  });
});
