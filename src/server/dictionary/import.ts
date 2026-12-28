import { closeSync, fsyncSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openPromise, type Entry, type ZipFile } from "yauzl";
import { INDEXES, SCHEMA } from "./store.ts";

/** Far above any real file inside a dictionary, which are a few megabytes. */
const MAX_FILE_BYTES = 256 * 1024 * 1024;

/** A problem with the file itself, worded for the person who picked it. */
export class ImportError extends Error {}

async function read(zip: ZipFile, entry: Entry): Promise<string> {
  if (entry.uncompressedSize > MAX_FILE_BYTES) throw new ImportError(`${entry.fileName} is too large.`);
  const chunks: Buffer[] = [];
  for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
}

async function readRows(zip: ZipFile, entry: Entry): Promise<unknown[][]> {
  let rows: unknown;
  try {
    rows = JSON.parse(await read(zip, entry));
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(`${entry.fileName} is damaged.`);
  }
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new ImportError(`${entry.fileName} is damaged.`);
  return rows;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Turns a Yomitan dictionary zip into a database at `out`, which must not exist yet. */
export async function importDictionary(
  path: string,
  out: string,
  onProgress: (progress: number) => void = () => {},
): Promise<void> {
  let zip: ZipFile;
  try {
    zip = await openPromise(path, { lazyEntries: true, autoClose: false });
  } catch {
    throw new ImportError("This is not a zip file.");
  }
  let db: DatabaseSync | undefined;
  try {
    const files = new Map<string, Entry>();
    try {
      for await (const entry of zip.eachEntry()) files.set(entry.fileName, entry);
    } catch {
      throw new ImportError("This zip file is damaged.");
    }
    const indexFile = files.get("index.json");
    if (!indexFile) throw new ImportError("This is not a Yomitan dictionary: it has no index.json.");
    let index: Record<string, unknown>;
    try {
      index = JSON.parse(await read(zip, indexFile)) as Record<string, unknown>;
    } catch {
      throw new ImportError("index.json is damaged.");
    }
    const title = text(index.title).trim();
    if (!title) throw new ImportError("This dictionary has no title.");
    if ((index.format ?? index.version) !== 3) {
      throw new ImportError("This dictionary uses an old format. Only format 3 works.");
    }

    const banks = [...files.values()].filter((entry) => /^term_(meta_)?bank_\d+\.json$/.test(entry.fileName));
    if (banks.length === 0) throw new ImportError("This dictionary has no words. Kanji dictionaries don't work yet.");
    const totalBytes = banks.reduce((sum, entry) => sum + entry.uncompressedSize, 0) || 1;

    db = new DatabaseSync(out);
    // A failed import is thrown away whole, so there is nothing to roll back.
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY;");
    db.exec(SCHEMA);
    const addTerm = db.prepare(
      "INSERT INTO terms (expression, reading, rules, score, tags, glossary) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const addMeta = db.prepare("INSERT INTO term_meta VALUES (?, ?, ?)");
    let terms = 0;
    let meta = 0;
    let hasRules = false;
    let doneBytes = 0;

    for (const entry of banks) {
      const rows = await readRows(zip, entry);
      db.exec("BEGIN");
      if (entry.fileName.startsWith("term_meta")) {
        for (const [expression, mode, data] of rows) {
          if (mode !== "freq" && mode !== "pitch") continue;
          addMeta.run(text(expression), mode, JSON.stringify(data ?? null));
          meta++;
        }
      } else {
        for (const [expression, reading, tags, rules, score, glossary, , termTags] of rows) {
          if (!text(expression) || !Array.isArray(glossary)) continue;
          addTerm.run(
            text(expression),
            text(reading) || text(expression),
            text(rules),
            typeof score === "number" ? score : 0,
            [text(tags), text(termTags)].join(" ").trim(),
            JSON.stringify(glossary),
          );
          if (text(rules)) hasRules = true;
          terms++;
        }
      }
      db.exec("COMMIT");
      doneBytes += entry.uncompressedSize;
      onProgress((doneBytes / totalBytes) * 0.95); // the indexes take the rest
    }

    const stylesFile = files.get("styles.css");
    const styles = stylesFile ? await read(zip, stylesFile) : "";
    db.exec(INDEXES);
    db.prepare("INSERT INTO info VALUES (?, ?, ?, ?, ?, ?)").run(
      title,
      terms,
      meta,
      Number(hasRules),
      text(index.frequencyMode) || null,
      styles,
    );
    db.close();
    db = undefined;
    const file = openSync(out, "r+");
    fsyncSync(file);
    closeSync(file);
    onProgress(1);
  } finally {
    db?.close();
    zip.close();
  }
}
