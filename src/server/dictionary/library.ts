import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { Worker } from "node:worker_threads";
import type { DictionaryList, Import } from "../../shared/dictionary.ts";
import type { WorkerMessage } from "./import-worker.ts";
import { Dictionary } from "./store.ts";

type RunImport = (zip: string, out: string, onProgress: (progress: number) => void) => Promise<void>;

const workerFile = import.meta.url.endsWith(".ts") ? "./import-worker.ts" : "./import-worker.js";

const importInWorker: RunImport = (zip, out, onProgress) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL(workerFile, import.meta.url), { workerData: { zip, out } });
    worker.on("message", (message: WorkerMessage) => {
      if ("progress" in message) onProgress(message.progress);
      else if ("done" in message) resolve();
      else {
        if (!message.expected) console.error("Dictionary import:", message.error);
        reject(new Error(message.expected ? message.error : "The import failed. See the server log."));
      }
    });
    worker.on("error", (error) => {
      console.error("Dictionary import:", error);
      reject(new Error("The import failed. See the server log."));
    });
    worker.on("exit", () => reject(new Error("The import stopped early."))); // no effect once settled
  });

/** Some titles end in a release date, so "JMdict [2026-12-28]" updates "JMdict [2026-11-01]". */
const family = (title: string) => title.replace(/\s*[[(][\d.-]+[\])]$/, "");

/** The imported dictionaries, in the order their definitions are shown. */
export class Library {
  #dictionaries: Dictionary[] = [];
  readonly #imports = new Map<string, Import>();
  readonly #dir: string;
  readonly #runImport: RunImport;
  #queue: Promise<void> = Promise.resolve();

  constructor(dir: string, runImport: RunImport = importInWorker) {
    this.#dir = join(dir, "dictionaries");
    this.#runImport = runImport;
    mkdirSync(this.#dir, { recursive: true });

    const order = this.#savedOrder();
    for (const file of readdirSync(this.#dir)) {
      if (file.endsWith(".tmp") || file.endsWith(".zip")) rmSync(join(this.#dir, file)); // cut off by a restart
      if (!file.endsWith(".db")) continue;
      const id = file.slice(0, -3);
      try {
        this.#dictionaries.push(new Dictionary(id, join(this.#dir, file)));
      } catch (error) {
        console.error(`Skipping dictionary ${file}:`, (error as Error).message);
      }
    }
    const place = (id: string) => (order.includes(id) ? order.indexOf(id) : Infinity);
    this.#dictionaries.sort((a, b) => (place(a.id) === place(b.id) ? 0 : place(a.id) - place(b.id)));
  }

  get dictionaries(): readonly Dictionary[] {
    return this.#dictionaries;
  }

  list(): DictionaryList {
    return {
      dictionaries: this.#dictionaries.map(({ id, info: { title, terms, meta } }) => ({ id, title, terms, meta })),
      imports: [...this.#imports.values()],
    };
  }

  /** Saves an upload and queues it. Resolves once the upload is complete. */
  async add(name: string, body: ReadableStream): Promise<Import> {
    const id = randomUUID();
    const zip = join(this.#dir, `${id}.zip`);
    try {
      await pipeline(Readable.fromWeb(body), createWriteStream(zip));
    } catch (error) {
      rmSync(zip, { force: true });
      throw error;
    }
    const job: Import = { id, name, state: "waiting", progress: 0, error: null };
    this.#imports.set(id, job);
    this.#queue = this.#queue.then(() => this.#import(job, zip));
    return job;
  }

  /** Resolves when no import is waiting or running. */
  idle(): Promise<void> {
    return this.#queue;
  }

  async #import(job: Import, zip: string): Promise<void> {
    const temporary = join(this.#dir, `${job.id}.tmp`);
    const path = join(this.#dir, `${job.id}.db`);
    job.state = "importing";
    try {
      await this.#runImport(zip, temporary, (progress) => (job.progress = progress));
      renameSync(temporary, path);
      const added = new Dictionary(job.id, path);
      const old = this.#dictionaries.findIndex(({ info }) => family(info.title) === family(added.info.title));
      if (old >= 0) this.#drop(this.#dictionaries.splice(old, 1, added)[0]!);
      else this.#dictionaries.push(added);
      this.#saveOrder();
      this.#imports.delete(job.id);
    } catch (error) {
      job.state = "failed";
      job.error = (error as Error).message;
    } finally {
      rmSync(zip, { force: true });
      rmSync(temporary, { force: true });
    }
  }

  /** Removes a dictionary, or the note about a failed import. */
  remove(id: string): boolean {
    if (this.#imports.get(id)?.state === "failed") return this.#imports.delete(id);
    const index = this.#dictionaries.findIndex((dictionary) => dictionary.id === id);
    if (index < 0) return false;
    this.#drop(this.#dictionaries.splice(index, 1)[0]!);
    this.#saveOrder();
    return true;
  }

  /** Puts the listed dictionaries first, in that order. */
  reorder(ids: string[]): void {
    const place = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
    this.#dictionaries.sort((a, b) => place(a.id) - place(b.id));
    this.#saveOrder();
  }

  close(): void {
    for (const dictionary of this.#dictionaries) dictionary.close();
  }

  #drop(dictionary: Dictionary): void {
    dictionary.close();
    rmSync(join(this.#dir, `${dictionary.id}.db`), { force: true });
  }

  #savedOrder(): string[] {
    const file = join(this.#dir, "order.json");
    try {
      return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as string[]) : [];
    } catch {
      return [];
    }
  }

  #saveOrder(): void {
    const file = join(this.#dir, "order.json");
    writeFileSync(`${file}.tmp`, JSON.stringify(this.#dictionaries.map(({ id }) => id)));
    renameSync(`${file}.tmp`, file);
  }
}
