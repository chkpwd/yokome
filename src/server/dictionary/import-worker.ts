import { parentPort, workerData } from "node:worker_threads";
import { importDictionary, ImportError } from "./import.ts";

/** Imports take a while, so they run beside the server instead of blocking it. */
export type WorkerMessage = { progress: number } | { error: string; expected: boolean } | { done: true };

const { zip, out } = workerData as { zip: string; out: string };
const send = (message: WorkerMessage) => parentPort!.postMessage(message);

try {
  await importDictionary(zip, out, (progress) => send({ progress }));
  send({ done: true });
} catch (error) {
  send({ error: (error as Error).message, expected: error instanceof ImportError });
}
