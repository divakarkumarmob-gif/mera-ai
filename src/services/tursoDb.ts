import { createClient, Client, InStatement } from "@libsql/client";
import crypto from "crypto";

// ---------------------------------------------------------------------------
// Turso (libSQL / SQLite) Firestore-Compatible Document Store
//
// Designed for Turso's Free Tier (500M row reads / 10M row writes / month):
// 1. PRIMARY KEY (col, id) WITHOUT ROWID -> doc(id).get() scans 1 row.
// 2. Indexed time columns (ts, created_at, created_at_camel, start_time) ->
//    ordered/ranged queries with LIMIT scan only the requested rows.
// 3. Nested subcollections stored via hierarchical collection path strings
//    (e.g. "whatsapp_auth/session/keys/pre-key/items").
// ---------------------------------------------------------------------------

const SENTINEL_BRAND = Symbol.for("friday.turso.fieldValue");

export type FieldValueSentinel =
  | { [SENTINEL_BRAND]: "serverTimestamp" }
  | { [SENTINEL_BRAND]: "delete" }
  | { [SENTINEL_BRAND]: "increment"; operand: number }
  | { [SENTINEL_BRAND]: "arrayUnion"; elements: any[] }
  | { [SENTINEL_BRAND]: "arrayRemove"; elements: any[] };

export const TursoFieldValue = {
  serverTimestamp(): FieldValueSentinel {
    return { [SENTINEL_BRAND]: "serverTimestamp" };
  },
  delete(): FieldValueSentinel {
    return { [SENTINEL_BRAND]: "delete" };
  },
  increment(n: number): FieldValueSentinel {
    return { [SENTINEL_BRAND]: "increment", operand: Number(n) || 0 };
  },
  arrayUnion(...elements: any[]): FieldValueSentinel {
    return { [SENTINEL_BRAND]: "arrayUnion", elements };
  },
  arrayRemove(...elements: any[]): FieldValueSentinel {
    return { [SENTINEL_BRAND]: "arrayRemove", elements };
  },
};

function detectSentinel(val: any): FieldValueSentinel | null {
  if (!val || typeof val !== "object") return null;
  if (SENTINEL_BRAND in val) return val as FieldValueSentinel;
  // Also tolerate firebase-admin FieldValue instances if a caller imports them directly
  const ctorName = val?.constructor?.name;
  if (ctorName === "ServerTimestampTransform") return TursoFieldValue.serverTimestamp();
  if (ctorName === "DeleteTransform") return TursoFieldValue.delete();
  if (ctorName === "NumericIncrementTransform" && typeof val.operand === "number") {
    return TursoFieldValue.increment(val.operand);
  }
  if (ctorName === "ArrayUnionTransform" && Array.isArray(val.elements)) {
    return TursoFieldValue.arrayUnion(...val.elements);
  }
  if (ctorName === "ArrayRemoveTransform" && Array.isArray(val.elements)) {
    return TursoFieldValue.arrayRemove(...val.elements);
  }
  return null;
}

function isPlainObject(val: any): val is Record<string, any> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  if (val instanceof Date || Buffer.isBuffer(val) || val instanceof Uint8Array) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function normalizeValue(val: any): any {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return Buffer.from(val).toString("base64");
  if (Array.isArray(val)) {
    return val.map((item) => normalizeValue(item)).filter((v) => v !== undefined);
  }
  if (isPlainObject(val)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined) continue;
      const normalized = normalizeValue(v);
      if (normalized !== undefined) out[k] = normalized;
    }
    return out;
  }
  return val;
}

function itemsEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

function applySentinelToValue(existingVal: any, sentinel: FieldValueSentinel): any {
  const kind = sentinel[SENTINEL_BRAND];
  if (kind === "serverTimestamp") return Date.now();
  if (kind === "delete") return undefined;
  if (kind === "increment") {
    const base = typeof existingVal === "number" && Number.isFinite(existingVal) ? existingVal : 0;
    return base + sentinel.operand;
  }
  if (kind === "arrayUnion") {
    const base = Array.isArray(existingVal) ? [...existingVal] : [];
    for (const item of sentinel.elements) {
      const normalized = normalizeValue(item);
      if (normalized !== undefined && !base.some((x) => itemsEqual(x, normalized))) {
        base.push(normalized);
      }
    }
    return base;
  }
  if (kind === "arrayRemove") {
    const base = Array.isArray(existingVal) ? existingVal : [];
    const removals = sentinel.elements.map((e) => normalizeValue(e));
    return base.filter((x) => !removals.some((r) => itemsEqual(x, r)));
  }
  return existingVal;
}

function resolveFreshObject(input: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, rawVal] of Object.entries(input)) {
    if (rawVal === undefined) continue;
    const sentinel = detectSentinel(rawVal);
    if (sentinel) {
      const resolved = applySentinelToValue(undefined, sentinel);
      if (resolved !== undefined) out[key] = resolved;
    } else if (isPlainObject(rawVal)) {
      out[key] = resolveFreshObject(rawVal);
    } else {
      const normalized = normalizeValue(rawVal);
      if (normalized !== undefined) out[key] = normalized;
    }
  }
  return out;
}

function deepMergeWithSentinels(target: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = { ...target };
  for (const [key, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    const sentinel = detectSentinel(rawVal);
    if (sentinel) {
      const nextVal = applySentinelToValue(result[key], sentinel);
      if (nextVal === undefined) {
        delete result[key];
      } else {
        result[key] = nextVal;
      }
    } else if (isPlainObject(rawVal) && isPlainObject(result[key])) {
      result[key] = deepMergeWithSentinels(result[key], rawVal);
    } else if (isPlainObject(rawVal)) {
      result[key] = resolveFreshObject(rawVal);
    } else {
      const normalized = normalizeValue(rawVal);
      if (normalized !== undefined) result[key] = normalized;
    }
  }
  return result;
}

function applyDotNotationUpdate(target: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = structuredClone(target);
  for (const [rawKey, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    if (!rawKey.includes(".")) {
      const sentinel = detectSentinel(rawVal);
      if (sentinel) {
        const nextVal = applySentinelToValue(result[rawKey], sentinel);
        if (nextVal === undefined) delete result[rawKey];
        else result[rawKey] = nextVal;
      } else if (isPlainObject(rawVal)) {
        result[rawKey] = resolveFreshObject(rawVal);
      } else {
        const normalized = normalizeValue(rawVal);
        if (normalized !== undefined) result[rawKey] = normalized;
      }
      continue;
    }

    const parts = rawKey.split(".").filter(Boolean);
    let cursor: Record<string, any> = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!isPlainObject(cursor[part])) cursor[part] = {};
      cursor = cursor[part];
    }
    const leaf = parts[parts.length - 1];
    const sentinel = detectSentinel(rawVal);
    if (sentinel) {
      const nextVal = applySentinelToValue(cursor[leaf], sentinel);
      if (nextVal === undefined) delete cursor[leaf];
      else cursor[leaf] = nextVal;
    } else if (isPlainObject(rawVal)) {
      cursor[leaf] = resolveFreshObject(rawVal);
    } else {
      const normalized = normalizeValue(rawVal);
      if (normalized !== undefined) cursor[leaf] = normalized;
    }
  }
  return result;
}

function generateAutoId(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.randomBytes(20);
  let id = "";
  for (let i = 0; i < 20; i++) {
    id += chars[bytes[i] % chars.length];
  }
  return id;
}

function normalizeCollectionPath(colPath: string): string {
  return colPath.replace(/^\/+|\/+$/g, "");
}

function extractIndexedColumns(doc: Record<string, any>) {
  const numOrNull = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    ts: numOrNull(doc.timestamp),
    createdAt: numOrNull(doc.created_at),
    createdAtCamel: numOrNull(doc.createdAt),
    startTime: numOrNull(doc.startTime),
  };
}

const INDEXED_FIELD_TO_SQL_COL: Record<string, string> = {
  timestamp: "ts",
  created_at: "created_at",
  createdAt: "created_at_camel",
  startTime: "start_time",
};

function sanitizeJsonFieldPath(field: string): string {
  if (!/^[a-zA-Z0-9_.-]+$/.test(field)) {
    throw new Error(`[TursoDB] Invalid query field path: "${field}"`);
  }
  return field;
}

function fieldToSqlExpr(field: string, preferNumericIndex = false): string {
  if (preferNumericIndex && field in INDEXED_FIELD_TO_SQL_COL) {
    return INDEXED_FIELD_TO_SQL_COL[field];
  }
  const safeField = sanitizeJsonFieldPath(field);
  return `json_extract(data, '$.${safeField}')`;
}

function toSqlArg(val: any): string | number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "string") return val;
  return JSON.stringify(val);
}

type WhereFilter = {
  field: string;
  op: string;
  value: any;
};

type OrderByClause = {
  field: string;
  direction: "asc" | "desc";
};

export interface TursoDocRefLike {
  id: string;
  path: string;
  collection(subName: string): any;
  get(): Promise<TursoDocSnapshot>;
  set(data: Record<string, any>, options?: { merge?: boolean }): Promise<void>;
  update(data: Record<string, any>): Promise<void>;
  delete(): Promise<void>;
}

export interface TursoDocSnapshot {
  id: string;
  exists: boolean;
  ref: TursoDocRefLike;
  data(): Record<string, any> | undefined;
  get(fieldPath: string): any;
}

export interface TursoQuerySnapshot {
  empty: boolean;
  size: number;
  docs: TursoDocSnapshot[];
  forEach(callback: (doc: TursoDocSnapshot) => void): void;
}

interface BatchOp {
  kind: "set" | "update" | "delete";
  col: string;
  id: string;
  data?: Record<string, any>;
  merge?: boolean;
}

export function createTursoFirestoreDb(client: Client) {
  let schemaReadyPromise: Promise<void> | null = null;

  async function ensureSchema(): Promise<void> {
    if (schemaReadyPromise) return schemaReadyPromise;
    schemaReadyPromise = (async () => {
      await client.batch(
        [
          `CREATE TABLE IF NOT EXISTS documents (
            col TEXT NOT NULL,
            id TEXT NOT NULL,
            data TEXT NOT NULL,
            ts REAL,
            created_at REAL,
            created_at_camel REAL,
            start_time REAL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (col, id)
          ) WITHOUT ROWID`,
          `CREATE INDEX IF NOT EXISTS idx_documents_col_ts ON documents (col, ts DESC)`,
          `CREATE INDEX IF NOT EXISTS idx_documents_col_created_at ON documents (col, created_at DESC)`,
          `CREATE INDEX IF NOT EXISTS idx_documents_col_created_camel ON documents (col, created_at_camel DESC)`,
          `CREATE INDEX IF NOT EXISTS idx_documents_col_start_time ON documents (col, start_time DESC)`,
        ],
        "write"
      );
    })().catch((err) => {
      // Allow retry if transient error occurs on boot
      schemaReadyPromise = null;
      throw err;
    });
    return schemaReadyPromise;
  }

  function makeDocSnapshot(col: string, id: string, rawJson: string | null): TursoDocSnapshot {
    const ref = new TursoDocRef(col, id);
    if (rawJson === null) {
      return {
        id,
        exists: false,
        ref,
        data: () => undefined,
        get: () => undefined,
      };
    }
    const parsed = JSON.parse(rawJson) as Record<string, any>;
    return {
      id,
      exists: true,
      ref,
      data: () => structuredClone(parsed),
      get: (fieldPath: string) => {
        const parts = fieldPath.split(".");
        let cur: any = parsed;
        for (const p of parts) {
          if (cur == null || typeof cur !== "object") return undefined;
          cur = cur[p];
        }
        return cur;
      },
    };
  }

  function buildUpsertStatement(col: string, id: string, docData: Record<string, any>): InStatement {
    const idx = extractIndexedColumns(docData);
    return {
      sql: `INSERT INTO documents (col, id, data, ts, created_at, created_at_camel, start_time, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(col, id) DO UPDATE SET
              data = excluded.data,
              ts = excluded.ts,
              created_at = excluded.created_at,
              created_at_camel = excluded.created_at_camel,
              start_time = excluded.start_time,
              updated_at = excluded.updated_at`,
      args: [
        col,
        id,
        JSON.stringify(docData),
        idx.ts,
        idx.createdAt,
        idx.createdAtCamel,
        idx.startTime,
        Date.now(),
      ],
    };
  }

  class TursoDocRef {
    public readonly id: string;
    public readonly path: string;
    private readonly col: string;

    constructor(col: string, id: string) {
      this.col = normalizeCollectionPath(col);
      this.id = id;
      this.path = `${this.col}/${this.id}`;
    }

    public collection(subName: string): TursoQuery {
      return new TursoQuery(`${this.col}/${this.id}/${normalizeCollectionPath(subName)}`);
    }

    public async get(): Promise<TursoDocSnapshot> {
      await ensureSchema();
      const res = await client.execute({
        sql: "SELECT data FROM documents WHERE col = ? AND id = ? LIMIT 1",
        args: [this.col, this.id],
      });
      if (res.rows.length === 0) {
        return makeDocSnapshot(this.col, this.id, null);
      }
      return makeDocSnapshot(this.col, this.id, String(res.rows[0].data));
    }

    public async set(data: Record<string, any>, options?: { merge?: boolean }): Promise<void> {
      await ensureSchema();
      let finalDoc: Record<string, any>;
      if (options?.merge) {
        const existingSnap = await this.get();
        const existingData = existingSnap.exists ? existingSnap.data() || {} : {};
        finalDoc = deepMergeWithSentinels(existingData, data || {});
      } else {
        finalDoc = resolveFreshObject(data || {});
      }
      await client.execute(buildUpsertStatement(this.col, this.id, finalDoc));
    }

    public async update(data: Record<string, any>): Promise<void> {
      await ensureSchema();
      const existingSnap = await this.get();
      if (!existingSnap.exists) {
        const err: any = new Error(`NOT_FOUND: No document to update: ${this.path}`);
        err.code = 5;
        throw err;
      }
      const merged = applyDotNotationUpdate(existingSnap.data() || {}, data || {});
      await client.execute(buildUpsertStatement(this.col, this.id, merged));
    }

    public async delete(): Promise<void> {
      await ensureSchema();
      await client.execute({
        sql: "DELETE FROM documents WHERE col = ? AND id = ?",
        args: [this.col, this.id],
      });
    }
  }

  class TursoQuery {
    protected readonly col: string;
    protected readonly filters: WhereFilter[];
    protected readonly orders: OrderByClause[];
    protected readonly limitCount?: number;

    constructor(
      col: string,
      filters: WhereFilter[] = [],
      orders: OrderByClause[] = [],
      limitCount?: number
    ) {
      this.col = normalizeCollectionPath(col);
      this.filters = filters;
      this.orders = orders;
      this.limitCount = limitCount;
    }

    public doc(id?: string): TursoDocRef {
      const docId = id && id.trim() ? id.trim() : generateAutoId();
      return new TursoDocRef(this.col, docId);
    }

    public async add(data: Record<string, any>): Promise<TursoDocRef> {
      const ref = this.doc();
      await ref.set(data);
      return ref;
    }

    public where(field: string, op: string, value: any): TursoQuery {
      return new TursoQuery(
        this.col,
        [...this.filters, { field, op, value }],
        this.orders,
        this.limitCount
      );
    }

    public orderBy(field: string, direction: "asc" | "desc" = "asc"): TursoQuery {
      const dir = String(direction).toLowerCase() === "desc" ? "desc" : "asc";
      return new TursoQuery(
        this.col,
        this.filters,
        [...this.orders, { field, direction: dir }],
        this.limitCount
      );
    }

    public limit(n: number): TursoQuery {
      return new TursoQuery(this.col, this.filters, this.orders, Math.max(0, Math.floor(n)));
    }

    public async get(): Promise<TursoQuerySnapshot> {
      await ensureSchema();
      if (this.limitCount === 0) {
        return { empty: true, size: 0, docs: [], forEach: () => {} };
      }

      const whereSql: string[] = ["col = ?"];
      const args: Array<string | number | null> = [this.col];

      for (const f of this.filters) {
        const useNumIdx = typeof f.value === "number" && f.field in INDEXED_FIELD_TO_SQL_COL;
        const expr = fieldToSqlExpr(f.field, useNumIdx);
        const safePath = sanitizeJsonFieldPath(f.field);

        if (f.op === "==" || f.op === "=") {
          if (f.value === null) {
            whereSql.push(`json_type(data, '$.${safePath}') = 'null'`);
          } else {
            whereSql.push(`${expr} = ?`);
            args.push(toSqlArg(f.value));
          }
        } else if (f.op === "!=") {
          if (f.value === null) {
            whereSql.push(`(json_type(data, '$.${safePath}') IS NOT NULL AND json_type(data, '$.${safePath}') != 'null')`);
          } else {
            whereSql.push(`(${expr} IS NOT NULL AND ${expr} != ?)`);
            args.push(toSqlArg(f.value));
          }
        } else if (f.op === "<" || f.op === "<=" || f.op === ">" || f.op === ">=") {
          whereSql.push(`(${expr} IS NOT NULL AND ${expr} ${f.op} ?)`);
          args.push(toSqlArg(f.value));
        } else if (f.op === "in") {
          const arr = Array.isArray(f.value) ? f.value : [];
          if (arr.length === 0) {
            return { empty: true, size: 0, docs: [], forEach: () => {} };
          }
          const placeholders = arr.map(() => "?").join(", ");
          whereSql.push(`${expr} IN (${placeholders})`);
          for (const v of arr) args.push(toSqlArg(v));
        } else if (f.op === "not-in") {
          const arr = Array.isArray(f.value) ? f.value : [];
          if (arr.length > 0) {
            const placeholders = arr.map(() => "?").join(", ");
            whereSql.push(`(${expr} IS NULL OR ${expr} NOT IN (${placeholders}))`);
            for (const v of arr) args.push(toSqlArg(v));
          }
        } else if (f.op === "array-contains") {
          whereSql.push(
            `EXISTS (SELECT 1 FROM json_each(documents.data, '$.${safePath}') WHERE json_each.value = ?)`
          );
          args.push(toSqlArg(f.value));
        } else if (f.op === "array-contains-any") {
          const arr = Array.isArray(f.value) ? f.value : [];
          if (arr.length === 0) {
            return { empty: true, size: 0, docs: [], forEach: () => {} };
          }
          const placeholders = arr.map(() => "?").join(", ");
          whereSql.push(
            `EXISTS (SELECT 1 FROM json_each(documents.data, '$.${safePath}') WHERE json_each.value IN (${placeholders}))`
          );
          for (const v of arr) args.push(toSqlArg(v));
        } else {
          throw new Error(`[TursoDB] Unsupported where operator: "${f.op}"`);
        }
      }

      const orderClauses: string[] = [];
      for (const o of this.orders) {
        const expr = fieldToSqlExpr(o.field, true);
        // Match Firestore semantics: docs missing the orderBy field are excluded
        whereSql.push(`${expr} IS NOT NULL`);
        orderClauses.push(`${expr} ${o.direction === "desc" ? "DESC" : "ASC"}`);
      }

      let sql = `SELECT id, data FROM documents WHERE ${whereSql.join(" AND ")}`;
      if (orderClauses.length > 0) {
        sql += ` ORDER BY ${orderClauses.join(", ")}`;
      }
      if (typeof this.limitCount === "number") {
        sql += ` LIMIT ${this.limitCount}`;
      }

      const res = await client.execute({ sql, args });
      const docs = res.rows.map((row) =>
        makeDocSnapshot(this.col, String(row.id), String(row.data))
      );

      return {
        empty: docs.length === 0,
        size: docs.length,
        docs,
        forEach(cb: (doc: TursoDocSnapshot) => void) {
          for (const d of docs) cb(d);
        },
      };
    }
  }

  class TursoWriteBatch {
    private ops: BatchOp[] = [];

    private extractRef(docRef: any): { col: string; id: string } {
      if (docRef instanceof TursoDocRef) {
        return { col: (docRef as any).col, id: docRef.id };
      }
      const fullPath = String(docRef?.path || "").replace(/^\/+|\/+$/g, "");
      const idx = fullPath.lastIndexOf("/");
      if (idx <= 0) {
        throw new Error(`[TursoDB] Invalid document reference in batch: ${fullPath}`);
      }
      return { col: fullPath.slice(0, idx), id: fullPath.slice(idx + 1) };
    }

    public set(docRef: any, data: Record<string, any>, options?: { merge?: boolean }) {
      const { col, id } = this.extractRef(docRef);
      this.ops.push({ kind: "set", col, id, data: data || {}, merge: !!options?.merge });
      return this;
    }

    public update(docRef: any, data: Record<string, any>) {
      const { col, id } = this.extractRef(docRef);
      this.ops.push({ kind: "update", col, id, data: data || {} });
      return this;
    }

    public delete(docRef: any) {
      const { col, id } = this.extractRef(docRef);
      this.ops.push({ kind: "delete", col, id });
      return this;
    }

    public async commit(): Promise<void> {
      if (this.ops.length === 0) return;
      await ensureSchema();

      // Batch-prefetch existing docs only for merge / update operations
      const neededByCol = new Map<string, Set<string>>();
      for (const op of this.ops) {
        if ((op.kind === "set" && op.merge) || op.kind === "update") {
          if (!neededByCol.has(op.col)) neededByCol.set(op.col, new Set());
          neededByCol.get(op.col)!.add(op.id);
        }
      }

      const existingMap = new Map<string, Record<string, any>>();
      for (const [col, idSet] of neededByCol.entries()) {
        const ids = Array.from(idSet);
        const placeholders = ids.map(() => "?").join(", ");
        const res = await client.execute({
          sql: `SELECT id, data FROM documents WHERE col = ? AND id IN (${placeholders})`,
          args: [col, ...ids],
        });
        for (const row of res.rows) {
          existingMap.set(`${col}/${String(row.id)}`, JSON.parse(String(row.data)));
        }
      }

      const statements: InStatement[] = [];
      for (const op of this.ops) {
        const key = `${op.col}/${op.id}`;
        if (op.kind === "delete") {
          existingMap.delete(key);
          statements.push({
            sql: "DELETE FROM documents WHERE col = ? AND id = ?",
            args: [op.col, op.id],
          });
        } else if (op.kind === "set" && !op.merge) {
          const fresh = resolveFreshObject(op.data || {});
          existingMap.set(key, fresh);
          statements.push(buildUpsertStatement(op.col, op.id, fresh));
        } else if (op.kind === "set" && op.merge) {
          const prev = existingMap.get(key) || {};
          const merged = deepMergeWithSentinels(prev, op.data || {});
          existingMap.set(key, merged);
          statements.push(buildUpsertStatement(op.col, op.id, merged));
        } else if (op.kind === "update") {
          const prev = existingMap.get(key);
          if (!prev) {
            const err: any = new Error(`NOT_FOUND: No document to update in batch: ${key}`);
            err.code = 5;
            throw err;
          }
          const updated = applyDotNotationUpdate(prev, op.data || {});
          existingMap.set(key, updated);
          statements.push(buildUpsertStatement(op.col, op.id, updated));
        }
      }

      // Execute in chunks of 500 statements
      const CHUNK_SIZE = 500;
      for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
        await client.batch(statements.slice(i, i + CHUNK_SIZE), "write");
      }
      this.ops = [];
    }
  }

  return {
    collection(colPath: string) {
      return new TursoQuery(colPath);
    },
    doc(docPath: string) {
      const clean = normalizeCollectionPath(docPath);
      const idx = clean.lastIndexOf("/");
      if (idx <= 0) {
        throw new Error(`[TursoDB] Invalid document path: "${docPath}"`);
      }
      return new TursoDocRef(clean.slice(0, idx), clean.slice(idx + 1));
    },
    batch() {
      return new TursoWriteBatch();
    },
    settings(_opts: Record<string, any>) {
      // No-op for Firestore compatibility
    },
    _rawClient: client,
    _ensureSchema: ensureSchema,
  };
}

export function createTursoClientFromEnv(): Client | null {
  const url = (process.env.TURSO_DATABASE_URL || "").trim();
  if (!url) return null;
  const authToken = (process.env.TURSO_AUTH_TOKEN || "").trim() || undefined;
  return createClient({ url, authToken });
}
