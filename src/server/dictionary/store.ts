import { DatabaseSync, type StatementSync } from "node:sqlite";

/**
 * Each dictionary is one SQLite file. It is written once and then only read,
 * so replacing or removing one is a rename or a delete.
 */
export const SCHEMA = `
  CREATE TABLE info (
    title TEXT NOT NULL, terms INTEGER NOT NULL, meta INTEGER NOT NULL,
    has_rules INTEGER NOT NULL, frequency_mode TEXT, styles TEXT NOT NULL
  );
  CREATE TABLE terms (
    id INTEGER PRIMARY KEY, expression TEXT NOT NULL, reading TEXT NOT NULL,
    rules TEXT NOT NULL, score REAL NOT NULL, tags TEXT NOT NULL, glossary TEXT NOT NULL
  );
  CREATE TABLE term_meta (expression TEXT NOT NULL, mode TEXT NOT NULL, data TEXT NOT NULL);
`;
/** Made after the rows, which is quicker. */
export const INDEXES = `
  CREATE INDEX terms_expression ON terms (expression);
  CREATE INDEX terms_reading ON terms (reading);
  CREATE INDEX term_meta_expression ON term_meta (expression);
`;

export interface Info {
  title: string;
  terms: number;
  meta: number;
  has_rules: number;
  frequency_mode: string | null;
  styles: string;
}

export interface TermRow {
  id: number;
  expression: string;
  reading: string;
  rules: string;
  score: number;
}

export interface MetaRow {
  expression: string;
  mode: string;
  data: string;
}

export class Dictionary {
  readonly id: string;
  readonly info: Info;
  readonly #db: DatabaseSync;
  readonly #find: StatementSync;
  readonly #content: StatementSync;
  readonly #meta: StatementSync;

  constructor(id: string, path: string) {
    this.id = id;
    this.#db = new DatabaseSync(path, { readOnly: true });
    this.info = this.#db.prepare("SELECT * FROM info").get() as unknown as Info;
    this.#find = this.#db.prepare(`
      SELECT id, expression, reading, rules, score FROM terms
      WHERE expression IN (SELECT value FROM json_each(?1)) OR reading IN (SELECT value FROM json_each(?1))
    `);
    this.#content = this.#db.prepare("SELECT tags, glossary FROM terms WHERE id = ?");
    this.#meta = this.#db.prepare(`
      SELECT expression, mode, data FROM term_meta WHERE expression IN (SELECT value FROM json_each(?))
    `);
  }

  find(words: string[]): TermRow[] {
    return this.#find.all(JSON.stringify(words)) as unknown as TermRow[];
  }

  content(id: number): { tags: string; glossary: string } {
    return this.#content.get(id) as { tags: string; glossary: string };
  }

  meta(words: string[]): MetaRow[] {
    return this.#meta.all(JSON.stringify(words)) as unknown as MetaRow[];
  }

  close(): void {
    this.#db.close();
  }
}
