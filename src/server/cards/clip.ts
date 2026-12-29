import { spawn } from "node:child_process";

/** Where ffmpeg reads the video from. */
export interface Source {
  url: string;
  headers: Record<string, string>;
}

const TIMEOUT_MS = 45_000;

function ffmpeg(source: Source, startMs: number, before: string[], after: string[]): Promise<Buffer> {
  const headers = Object.entries(source.headers).map(([name, value]) => `${name}: ${value}\r\n`).join("");
  const args = [
    "-nostdin", "-v", "error", "-threads", "2",
    // Before the input, a seek is quick, and exact because the result is encoded anew.
    "-ss", String(Math.max(startMs, 0) / 1000), ...before,
    "-headers", headers, "-i", source.url,
    ...after, "pipe:1",
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS, killSignal: "SIGKILL" });
    const output: Buffer[] = [];
    let problem = "";
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (problem = (problem + chunk.toString()).slice(-500)));
    child.on("error", reject);
    child.on("close", (code) => {
      const data = Buffer.concat(output);
      if (code === 0 && data.length > 0) resolve(data);
      else reject(new Error(`ffmpeg failed (${code}): ${problem.trim().split("\n").at(-1) ?? ""}`));
    });
  });
}

/** An MP3 of the sound between two times. `track` counts audio tracks from 0. */
export function audioClip(source: Source, track: number, startMs: number, endMs: number): Promise<Buffer> {
  return ffmpeg(source, startMs, ["-t", String((endMs - Math.max(startMs, 0)) / 1000)], [
    "-map", `0:a:${track}`, "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3",
  ]);
}

/** A JPEG of the picture at a time. */
export function still(source: Source, atMs: number): Promise<Buffer> {
  return ffmpeg(source, atMs, [], [
    "-map", "0:v:0", "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-q:v", "4", "-c:v", "mjpeg", "-f", "image2pipe",
  ]);
}
