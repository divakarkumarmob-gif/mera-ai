import { db } from "./firebaseAdmin";

export interface ContactEntry {
  id: string;
  name: string;
  phone: string;
  relation?: string;
  email?: string;
  googleResourceName?: string;
  dateAdded: string;
  timestamp: number;
}

// Firestore layout: contacts/{contactId}
const contactsCollection = () => db.collection("contacts");

class ContactsService {
  // In-memory contact cache for resilient offline performance
  private inMemoryContacts: Map<string, ContactEntry> = new Map();

  /**
   * Saves or updates a contact in Firestore with in-memory fallback.
   */
  public async saveContact(name: string, phone: string, relation?: string): Promise<ContactEntry> {
    const cleanPhone = phone.replace(/[\s\-\(\)\+]/g, "").trim();
    const now = Date.now();

    // Normalize robustly using the last 10 digits — handles leading 0,
    // '91' country code, spaces mid-number, or any other stray formatting
    const last10 = cleanPhone.replace(/\D/g, "").slice(-10);
    let normalizedPhone = last10.length === 10 ? `91${last10}` : cleanPhone;
    let cleanName = (name || "Contact").trim();
    let cleanRelation = relation?.trim() || "";

    let id = Math.random().toString(36).substring(2, 9);

    // 1. Check in-memory cache first for instant hit without waiting for Firestore
    for (const [memId, c] of this.inMemoryContacts.entries()) {
      const cPhone10 = (c.phone || "").replace(/\D/g, "").slice(-10);
      if ((cleanName && c.name.toLowerCase() === cleanName.toLowerCase()) || (last10.length === 10 && cPhone10 === last10)) {
        id = memId;
        if (!normalizedPhone && c.phone) normalizedPhone = c.phone;
        if (cleanName === "Contact" && c.name) cleanName = c.name;
        if (!cleanRelation && c.relation) cleanRelation = c.relation;
        break;
      }
    }

    // 2. Try Firestore with a quick timeout fallback
    try {
      if (cleanName && cleanName.toLowerCase() !== "contact") {
        const snapPromise = contactsCollection()
          .where("nameLower", "==", cleanName.toLowerCase())
          .limit(1)
          .get();
        const existingSnap = await Promise.race([
          snapPromise,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout")), 1000)),
        ]);

        if (existingSnap && !existingSnap.empty) {
          id = existingSnap.docs[0].id;
          const oldData = existingSnap.docs[0].data() as ContactEntry;
          if (!normalizedPhone && oldData.phone) normalizedPhone = oldData.phone;
          if (!cleanRelation && oldData.relation) cleanRelation = oldData.relation;
        }
      }

      if (last10.length === 10) {
        const snapPromise = contactsCollection()
          .where("phoneLast10", "==", last10)
          .limit(1)
          .get();
        const existingPhoneSnap = await Promise.race([
          snapPromise,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout")), 1000)),
        ]);

        if (existingPhoneSnap && !existingPhoneSnap.empty) {
          id = existingPhoneSnap.docs[0].id;
          const oldData = existingPhoneSnap.docs[0].data() as ContactEntry;
          if (cleanName === "Contact" && oldData.name) cleanName = oldData.name;
          if (!cleanRelation && oldData.relation) cleanRelation = oldData.relation;
        }
      }
    } catch {
      // Memory fallback lookup already performed above
    }

    const entry: ContactEntry = {
      id,
      name: cleanName,
      phone: normalizedPhone,
      relation: cleanRelation,
      dateAdded: new Date(now).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      timestamp: now,
    };

    // Cache locally
    this.inMemoryContacts.set(id, entry);

    // Save to Firestore with silent offline fallback
    try {
      await contactsCollection()
        .doc(id)
        .set({ ...entry, nameLower: cleanName.toLowerCase(), phoneLast10: last10 });
    } catch (e: any) {
      console.warn("[Contacts] Firestore save warning, stored in-memory:", e?.message || e);
    }

    // Background push to Google Contacts (if connected)
    import("./googleSyncService")
      .then(async ({ googleSyncService }) => {
        const resourceName = await googleSyncService.pushContact(entry);
        if (resourceName && !entry.googleResourceName) {
          await this.attachGoogleMetadata(entry.id, { googleResourceName: resourceName });
        }
      })
      .catch(() => {});

    return entry;
  }

  /**
   * Sets or updates the relationship for a contact (e.g., 'girlfriend', 'bestfriend', 'family', 'brother').
   */
  public async setContactRelation(contactNameOrPhone: string, relation: string): Promise<ContactEntry | null> {
    const contact = await this.findContact(contactNameOrPhone);
    if (!contact || contact.id === "owner_default" || contact.id === "temp") {
      return null;
    }
    contact.relation = relation.trim();
    this.inMemoryContacts.set(contact.id, contact);
    try {
      await contactsCollection().doc(contact.id).set({ relation: relation.trim() }, { merge: true });
    } catch (e: any) {
      console.warn("[Contacts] Firestore relation update warning:", e?.message || e);
    }
    import("./googleSyncService")
      .then(({ googleSyncService }) => googleSyncService.pushContact(contact))
      .catch(() => {});
    return contact;
  }

  /**
   * Finds a contact by name, phone, relation, or boss/self alias.
   */
  public async findContact(query: string): Promise<ContactEntry | undefined> {
    const q = (query || "").toLowerCase().trim();
    const cleanDigits = query.replace(/\D/g, "");
    const queryLast10 = cleanDigits.slice(-10);

    // Fetch all contacts (Firestore + in-memory cache)
    const all = await this.getAllContacts();

    // 1. Phone matching — always compare by last 10 digits
    if (queryLast10.length === 10) {
      const phoneMatch = all.find((c) => {
        const cDigits = (c.phone || "").replace(/\D/g, "");
        return cDigits.slice(-10) === queryLast10;
      });
      if (phoneMatch) return phoneMatch;
    }

    // 2. Direct name match
    const direct = all.find((c) => c.name?.toLowerCase().trim() === q);
    if (direct) return direct;

    // 2.1 Boss / DK / Divakar / Self alias match
    const bossAliases = ["boss", "divakar", "dk", "divakar kumar", "self", "me", "mera number", "mere", "boss ka number"];
    if (bossAliases.includes(q)) {
      const bossMatch = all.find((c) => {
        const cName = c.name?.toLowerCase().trim() || "";
        const cRel = c.relation?.toLowerCase().trim() || "";
        return (
          cName === "dk" ||
          cName.includes("divakar") ||
          cName === "boss" ||
          cRel === "self" ||
          cRel === "owner" ||
          cRel === "boss"
        );
      });
      if (bossMatch) return bossMatch;

      // Check environment OWNER_WHATSAPP_NUMBER or provide clean default Boss contact
      const ownerEnv = (process.env.OWNER_WHATSAPP_NUMBER || process.env.BOSS_WHATSAPP_NUMBER || "").replace(/\D/g, "");
      const ownerLast10 = ownerEnv ? ownerEnv.slice(-10) : "";
      return {
        id: "owner_default",
        name: "DK (Boss)",
        phone: ownerLast10.length === 10 ? `91${ownerLast10}` : (ownerEnv || "919999999999"),
        relation: "owner",
        dateAdded: new Date().toLocaleString("en-IN"),
        timestamp: Date.now(),
      };
    }

    // 3. Partial name match
    const nameMatch = all.find((c) => c.name?.toLowerCase().includes(q) || q.includes(c.name?.toLowerCase()));
    if (nameMatch) return nameMatch;

    // 4. Relation match
    const relMatch = all.find((c) => c.relation && (c.relation.toLowerCase().includes(q) || q.includes(c.relation.toLowerCase())));
    if (relMatch) return relMatch;

    // 4.1 Lookup recent WhatsApp message senders & history
    try {
      const { whatsappHistoryEngine } = await import("./whatsapp/whatsappHistoryEngine");
      const recentMsgs = whatsappHistoryEngine.getCachedMessages();
      const matchInHistory = recentMsgs.find(
        (m) =>
          (m.senderName && (m.senderName.toLowerCase().includes(q) || q.includes(m.senderName.toLowerCase()))) &&
          m.senderPhone
      );
      if (matchInHistory) {
        const hEntry = await this.saveContact(matchInHistory.senderName, matchInHistory.senderPhone, "Friend / Contact");
        return hEntry;
      }
    } catch {}

    // 5. Unsaved pure phone number fallback
    if (queryLast10.length === 10) {
      return {
        id: "temp",
        name: query,
        phone: `91${queryLast10}`,
        dateAdded: new Date().toLocaleString("en-IN"),
        timestamp: Date.now(),
      };
    }

    return undefined;
  }

  /**
   * Deletes a contact by name or phone.
   */
  public async deleteContact(nameOrPhone: string): Promise<{ deleted: boolean; name?: string; phone?: string }> {
    try {
      const contact = await this.findContact(nameOrPhone);
      if (!contact || contact.id === "temp" || contact.id === "owner_default") {
        return { deleted: false };
      }

      this.inMemoryContacts.delete(contact.id);

      try {
        await contactsCollection().doc(contact.id).delete();
      } catch (err: any) {
        console.warn("[Contacts] Firestore delete warning:", err?.message || err);
      }

      if (contact.googleResourceName) {
        import("./googleSyncService")
          .then(({ googleSyncService }) => googleSyncService.deleteGoogleContact(contact.googleResourceName!))
          .catch(() => {});
      }

      return { deleted: true, name: contact.name, phone: contact.phone };
    } catch {
      return { deleted: false };
    }
  }

  private isHydrated = false;
  private lastHydrateAttemptAt = 0;
  private hydrateInFlight: Promise<ContactEntry[]> | null = null;

  /**
   * Retrieves all contacts, merging Firestore results and local memory cache.
   */
  public async getAllContacts(forceRefresh = false): Promise<ContactEntry[]> {
    if (!forceRefresh && (this.inMemoryContacts.size > 0 || this.isHydrated)) {
      return Array.from(this.inMemoryContacts.values()).sort((a, b) => b.timestamp - a.timestamp);
    }

    const now = Date.now();
    if (!forceRefresh && this.lastHydrateAttemptAt > 0 && now - this.lastHydrateAttemptAt < 30_000) {
      return Array.from(this.inMemoryContacts.values()).sort((a, b) => b.timestamp - a.timestamp);
    }

    if (this.hydrateInFlight) {
      return this.hydrateInFlight;
    }

    this.lastHydrateAttemptAt = now;
    this.hydrateInFlight = (async () => {
      let contacts: ContactEntry[] = [];
      try {
        const snapPromise = contactsCollection().orderBy("timestamp", "desc").get();
        const snap = await Promise.race([
          snapPromise,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Contacts Firestore timeout")), 1500)),
        ]);
        contacts = snap.docs.map((d) => this.stripInternal(d.data()));
        this.isHydrated = true;
      } catch {
        contacts = Array.from(this.inMemoryContacts.values()).sort((a, b) => b.timestamp - a.timestamp);
      } finally {
        this.hydrateInFlight = null;
      }

      // Cache locally
      contacts.forEach((c) => this.inMemoryContacts.set(c.id, c));
      return contacts;
    })();

    return this.hydrateInFlight;
  }

  /**
   * Compiles contact list as text for Gemini prompt injection.
   */
  public async compileContactsForPrompt(): Promise<string> {
    const contacts = await this.getAllContacts();
    if (contacts.length === 0) {
      return "No contacts saved yet. When DK gives you a contact name & number, use 'save_contact' to save them.";
    }
    return contacts.map((c) => `- ${c.name}${c.relation ? ` (${c.relation})` : ""}: +${c.phone}`).join("\n");
  }

  constructor() {
    this.purgeCorruptedContacts().catch(() => {});
  }

  /**
   * Cleans up any corrupted contact records created by legacy regex mangling.
   */
  public async purgeCorruptedContacts(): Promise<number> {
    const contacts = await this.getAllContacts();
    let purgedCount = 0;
    for (const c of contacts) {
      if (!c.id || c.id === "owner_default" || c.id === "temp") continue;
      const lower = (c.name || "").toLowerCase();
      const isCorrupted =
        lower.startsWith("ansi to us acce") ||
        lower.startsWith("ansi no tumare") ||
        lower.includes("to us acce") ||
        lower.includes("no tumare pass") ||
        (c.name.split(/\s+/).length > 4 && !c.phone);
      if (isCorrupted) {
        this.inMemoryContacts.delete(c.id);
        await contactsCollection().doc(c.id).delete().catch(() => {});
        purgedCount++;
      }
    }
    if (purgedCount > 0) {
      console.log(`[Contacts] Purged ${purgedCount} corrupted contact entries.`);
    }
    return purgedCount;
  }

  public async attachGoogleMetadata(
    id: string,
    meta: { googleResourceName?: string; email?: string }
  ): Promise<void> {
    const existing = this.inMemoryContacts.get(id);
    if (existing) {
      if (meta.googleResourceName) existing.googleResourceName = meta.googleResourceName;
      if (meta.email) existing.email = meta.email;
      this.inMemoryContacts.set(id, existing);
    }
    try {
      const patch: Record<string, any> = {};
      if (meta.googleResourceName) patch.googleResourceName = meta.googleResourceName;
      if (meta.email) patch.email = meta.email;
      if (Object.keys(patch).length > 0) {
        await contactsCollection().doc(id).set(patch, { merge: true });
      }
    } catch {}
  }

  public async upsertFromGoogle(input: {
    name: string;
    phone: string;
    relation?: string;
    email?: string;
    googleResourceName?: string;
  }): Promise<ContactEntry> {
    const cleanPhone = input.phone.replace(/[\s\-\(\)\+]/g, "").trim();
    const last10 = cleanPhone.replace(/\D/g, "").slice(-10);
    const normalizedPhone = last10.length === 10 ? `91${last10}` : cleanPhone;
    const now = Date.now();
    const id = input.googleResourceName
      ? `gcon_${input.googleResourceName.replace(/[^a-zA-Z0-9_-]/g, "").slice(-20)}`
      : Math.random().toString(36).substring(2, 9);

    const entry: ContactEntry = {
      id,
      name: input.name.trim(),
      phone: normalizedPhone,
      relation: input.relation?.trim() || "",
      email: input.email?.trim() || undefined,
      googleResourceName: input.googleResourceName,
      dateAdded: new Date(now).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      timestamp: now,
    };

    this.inMemoryContacts.set(id, entry);
    try {
      await contactsCollection().doc(id).set({
        ...entry,
        nameLower: entry.name.toLowerCase(),
        phoneLast10: last10,
      });
    } catch {}
    return entry;
  }

  private stripInternal(data: FirebaseFirestore.DocumentData): ContactEntry {
    const { nameLower, ...rest } = data;
    return rest as ContactEntry;
  }
}

export const contactsService = new ContactsService();
