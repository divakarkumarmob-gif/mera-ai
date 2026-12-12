import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createClient, Client } from "@libsql/client";
import { createTursoFirestoreDb, TursoFieldValue } from "../src/services/tursoDb";

describe("Turso Firestore-Compatible Database Adapter", () => {
  let client: Client;
  let db: ReturnType<typeof createTursoFirestoreDb>;

  beforeEach(async () => {
    client = createClient({ url: ":memory:" });
    db = createTursoFirestoreDb(client);
    await db._ensureSchema();
  });

  afterEach(() => {
    client.close();
  });

  it("supports basic CRUD, auto-id add(), merge sets, and dot-notation update()", async () => {
    const ref = await db.collection("users").add({
      name: "Boss DK",
      profile: { city: "Patna", role: "owner" },
      tags: ["founder"],
      score: 10,
      createdAt: TursoFieldValue.serverTimestamp(),
    });

    const snap1 = await ref.get();
    expect(snap1.exists).toBe(true);
    expect(snap1.data()?.name).toBe("Boss DK");
    expect(typeof snap1.data()?.createdAt).toBe("number");

    await ref.set(
      {
        profile: { country: "India" },
        score: TursoFieldValue.increment(5),
        tags: TursoFieldValue.arrayUnion("ai", "founder"),
      },
      { merge: true }
    );

    const snap2 = await ref.get();
    expect(snap2.data()?.profile).toEqual({ city: "Patna", role: "owner", country: "India" });
    expect(snap2.data()?.score).toBe(15);
    expect(snap2.data()?.tags).toEqual(["founder", "ai"]);

    await ref.update({
      "profile.city": "Delhi",
      tags: TursoFieldValue.arrayRemove("founder"),
      score: TursoFieldValue.delete(),
    });

    const snap3 = await ref.get();
    expect(snap3.data()?.profile?.city).toBe("Delhi");
    expect(snap3.data()?.tags).toEqual(["ai"]);
    expect(snap3.data()?.score).toBeUndefined();

    await expect(db.collection("users").doc("missing_id").update({ a: 1 })).rejects.toThrow(/NOT_FOUND/);

    await ref.delete();
    const snap4 = await ref.get();
    expect(snap4.exists).toBe(false);
  });

  it("supports nested subcollections and slash-separated collection paths identically", async () => {
    await db
      .collection("memory")
      .doc("self_play_gym")
      .collection("drills")
      .doc("d1")
      .set({ title: "Drill 1", timestamp: 1000 });

    const viaSlash = await db.collection("memory/self_play_gym/drills").doc("d1").get();
    expect(viaSlash.exists).toBe(true);
    expect(viaSlash.data()?.title).toBe("Drill 1");
  });

  it("supports where(), orderBy(), limit(), boolean, in, and array-contains queries", async () => {
    const col = db.collection("history");
    await col.doc("m1").set({ sender: "user", isActive: true, created_at: 100, tags: ["wa", "vip"] });
    await col.doc("m2").set({ sender: "ai", isActive: true, created_at: 200, tags: ["tg"] });
    await col.doc("m3").set({ sender: "user", isActive: false, created_at: 300, tags: ["wa"] });
    await col.doc("m4").set({ sender: "ai", isActive: true }); // missing created_at

    const ordered = await col.where("created_at", "<", 250).orderBy("created_at", "desc").limit(5).get();
    expect(ordered.docs.map((d) => d.id)).toEqual(["m2", "m1"]);

    const activeUsers = await col
      .where("isActive", "==", true)
      .where("sender", "in", ["user"])
      .get();
    expect(activeUsers.docs.map((d) => d.id)).toEqual(["m1"]);

    const waTagged = await col.where("tags", "array-contains", "wa").orderBy("created_at", "asc").get();
    expect(waTagged.docs.map((d) => d.id)).toEqual(["m1", "m3"]);
  });

  it("executes atomic write batches including set, merge, update, and delete", async () => {
    await db.collection("notes").doc("n1").set({ text: "old", count: 1 });
    await db.collection("notes").doc("n2").set({ text: "delete me" });

    const batch = db.batch();
    batch.update(db.collection("notes").doc("n1"), { count: TursoFieldValue.increment(4) });
    batch.delete(db.collection("notes").doc("n2"));
    batch.set(db.collection("notes").doc("n3"), { text: "new", tags: ["a"] }, { merge: true });
    await batch.commit();

    const n1 = await db.collection("notes").doc("n1").get();
    const n2 = await db.collection("notes").doc("n2").get();
    const n3 = await db.collection("notes").doc("n3").get();

    expect(n1.data()?.count).toBe(5);
    expect(n2.exists).toBe(false);
    expect(n3.data()?.text).toBe("new");
  });
});
