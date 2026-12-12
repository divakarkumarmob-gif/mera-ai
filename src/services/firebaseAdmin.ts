import admin from "firebase-admin";
import {
  createTursoClientFromEnv,
  createTursoFirestoreDb,
  TursoFieldValue,
} from "./tursoDb";

// ---------------------------------------------------------------------------
// Unified Database Layer: Turso (libSQL/SQLite) Primary + Firestore Legacy Fallback
//
// Primary (Turso Free Tier: 500M reads / 10M writes per month, zero card):
//   TURSO_DATABASE_URL=libsql://your-db-name.turso.io
//   TURSO_AUTH_TOKEN=your-turso-auth-token
//
// Legacy fallback (only used when TURSO_DATABASE_URL is not set):
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
// ---------------------------------------------------------------------------

function sanitizeValue(val?: string): string | undefined {
  if (!val) return undefined;
  let s = val.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function sanitizePrivateKey(rawKey?: string): string | undefined {
  if (!rawKey) return undefined;
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
  return key;
}

function buildCredential(): admin.credential.Credential | undefined {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      if (parsed.private_key) {
        parsed.private_key = sanitizePrivateKey(parsed.private_key);
      }
      return admin.credential.cert(parsed);
    } catch (err) {
      console.error("[FirebaseAdmin] Failed to parse FIREBASE_SERVICE_ACCOUNT JSON:", err);
    }
  }

  const projectId = sanitizeValue(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = sanitizeValue(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = sanitizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!projectId || !clientEmail || !privateKey) {
    return undefined;
  }

  return admin.credential.cert({
    projectId,
    clientEmail,
    privateKey,
  } as admin.ServiceAccount);
}

const tursoClient = createTursoClientFromEnv();
export const isTursoEnabled = Boolean(tursoClient);
export const dbProvider: "turso" | "firestore" = tursoClient ? "turso" : "firestore";

let resolvedDb: admin.firestore.Firestore;
let resolvedFieldValue: typeof admin.firestore.FieldValue;

if (tursoClient) {
  resolvedDb = createTursoFirestoreDb(tursoClient) as unknown as admin.firestore.Firestore;
  resolvedFieldValue = TursoFieldValue as unknown as typeof admin.firestore.FieldValue;
  console.log("[Database] ✅ Turso (libSQL) active as primary database.");
} else {
  if (!admin.apps.length) {
    const projectId = sanitizeValue(process.env.FIREBASE_PROJECT_ID);
    const credential = buildCredential();
    if (credential) {
      admin.initializeApp({ credential, projectId });
    } else {
      console.warn(
        "[Database] WARNING: Neither TURSO_DATABASE_URL nor Firebase credentials are set. " +
          "Configure TURSO_DATABASE_URL + TURSO_AUTH_TOKEN to enable persistence."
      );
      try {
        admin.initializeApp({ projectId });
      } catch {
        console.warn("[Database] Initialized without credentials.");
      }
    }
  }

  resolvedDb = admin.apps.length ? admin.firestore() : (null as unknown as admin.firestore.Firestore);
  if (resolvedDb) {
    try {
      resolvedDb.settings({
        ignoreUndefinedProperties: true,
        preferRest: true,
      });
    } catch {
      // ignore if settings already applied
    }
  }
  resolvedFieldValue = admin.firestore.FieldValue;
}

export const db = resolvedDb;
export const FieldValue = resolvedFieldValue;
export default admin;
