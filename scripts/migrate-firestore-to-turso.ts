/**
 * One-time Firestore -> Turso (libSQL) Data Migration Script
 *
 * Usage:
 *   Set TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, and your legacy FIREBASE_* env vars
 *   in .env, then run:
 *     npm run db:migrate:turso
 */

import dotenv from "dotenv";
import admin from "firebase-admin";
import { createClient } from "@libsql/client";
import { createTursoFirestoreDb } from "../src/services/tursoDb";

dotenv.config();

function sanitizePrivateKey(rawKey?: string): string | undefined {
  if (!rawKey) return undefined;
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  return key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
}

function convertFirestoreTypes(val: any): any {
  if (val === null || val === undefined) return val;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (val instanceof Date) return val.getTime();
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return Buffer.from(val).toString("base64");
  }
  if (Array.isArray(val)) return val.map(convertFirestoreTypes);
  if (typeof val === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = convertFirestoreTypes(v);
    }
    return out;
  }
  return val;
}

async function main() {
  const tursoUrl = (process.env.TURSO_DATABASE_URL || "").trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN || "").trim() || undefined;
  if (!tursoUrl) {
    console.error("❌ TURSO_DATABASE_URL is missing in environment.");
    process.exit(1);
  }

  let credential: admin.credential.Credential | undefined;
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    if (parsed.private_key) parsed.private_key = sanitizePrivateKey(parsed.private_key);
    credential = admin.credential.cert(parsed);
  } else if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    credential = admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID.trim(),
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL.trim(),
      privateKey: sanitizePrivateKey(process.env.FIREBASE_PRIVATE_KEY),
    } as admin.ServiceAccount);
  }

  if (!credential) {
    console.error("❌ Legacy Firebase credentials (FIREBASE_PROJECT_ID/CLIENT_EMAIL/PRIVATE_KEY) are missing.");
    process.exit(1);
  }

  if (!admin.apps.length) {
    admin.initializeApp({ credential });
  }
  const firestore = admin.firestore();
  firestore.settings({ ignoreUndefinedProperties: true, preferRest: true });

  const tursoClient = createClient({ url: tursoUrl, authToken: tursoToken });
  const tursoDb = createTursoFirestoreDb(tursoClient);
  await tursoDb._ensureSchema();

  let totalDocs = 0;
  const visitedCols = new Set<string>();

  function shouldTraverseSubcollections(colPath: string): boolean {
    return (
      colPath === "memory" ||
      colPath === "whatsapp_auth" ||
      colPath === "messenger_chats" ||
      colPath.startsWith("whatsapp_auth/")
    );
  }

  async function migrateCollection(
    colRef: admin.firestore.CollectionReference,
    colPath: string
  ): Promise<void> {
    if (visitedCols.has(colPath)) return;
    visitedCols.add(colPath);

    let snap: admin.firestore.QuerySnapshot;
    try {
      snap = await colRef.get();
    } catch (err: any) {
      console.warn(`⚠️ Skipping collection "${colPath}" read error:`, err?.message || err);
      return;
    }

    if (!snap.empty) {
      console.log(`📂 Migrating collection "${colPath}" (${snap.size} docs)...`);
      const batch = tursoDb.batch();
      let batchCount = 0;

      for (const docSnap of snap.docs) {
        const cleanData = convertFirestoreTypes(docSnap.data());
        batch.set(tursoDb.collection(colPath).doc(docSnap.id), cleanData);
        batchCount++;
        totalDocs++;

        if (batchCount >= 200) {
          await batch.commit();
          batchCount = 0;
        }
      }

      if (batchCount > 0) {
        await batch.commit();
      }
    }

    // Only traverse subcollections for known hierarchical root collections
    // (avoids burning 1 Firestore op per leaf doc & avoids REST transcode errors on unusual IDs).
    // Uses listDocuments() so virtual parent docs (e.g. memory/personalVault, whatsapp_auth/session) are discovered!
    if (shouldTraverseSubcollections(colPath)) {
      try {
        const docRefs = await colRef.listDocuments();
        for (const docRef of docRefs) {
          try {
            const subCols = await docRef.listCollections();
            for (const sub of subCols) {
              await migrateCollection(sub, `${colPath}/${docRef.id}/${sub.id}`);
            }
          } catch (subErr: any) {
            console.warn(`⚠️ Skipping subcollections for "${colPath}/${docRef.id}":`, subErr?.message || subErr);
          }
        }
      } catch (listErr: any) {
        console.warn(`⚠️ listDocuments failed for "${colPath}":`, listErr?.message || listErr);
      }
    }
  }

  const rootCols = await firestore.listCollections();
  for (const col of rootCols) {
    await migrateCollection(col, col.id);
  }

  // Explicitly ensure known hierarchical collections are checked even if root listCollections skipped virtual parents
  for (const knownRoot of ["memory", "whatsapp_auth", "messenger_chats"]) {
    await migrateCollection(firestore.collection(knownRoot), knownRoot);
  }

  console.log(`✅ Migration complete! Total documents migrated to Turso: ${totalDocs}`);
  tursoClient.close();
}

main().catch((err) => {
  console.error("❌ Migration failed:", err);
  process.exit(1);
});
