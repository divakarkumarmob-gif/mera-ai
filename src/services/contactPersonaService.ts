import { db } from "./firebaseAdmin";
import { contactsService } from "./contactsService";

export interface ContactPersonaConfig {
  id: string;
  phoneKey: string;          // Normalized digits (e.g. 919876543210) or raw LID digits
  phoneLast10?: string;      // Last 10 digits for robust Indian/global matching
  displayName?: string;      // Optional contact name if resolved
  personaInstruction: string;
  toneLabel?: string;
  isActive: boolean;
  setBy: string;
  createdAt: number;
  updatedAt: number;
}

const COLLECTION_NAME = "contact_personas";
const MAX_INSTRUCTION_LEN = 600;

class ContactPersonaService {
  private cacheByKey: Map<string, ContactPersonaConfig> = new Map();
  private cacheByLast10: Map<string, ContactPersonaConfig> = new Map();
  private isHydrated = false;
  private lastHydrateAttemptAt = 0;
  private hydratePromise: Promise<void> | null = null;

  private getCollection() {
    return db.collection(COLLECTION_NAME);
  }

  public normalizeTargetDigits(raw: string): { phoneKey: string; last10: string } {
    const stripped = String(raw || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    if (!stripped) return { phoneKey: "", last10: "" };
    if (stripped.length === 10) {
      return { phoneKey: `91${stripped}`, last10: stripped };
    }
    const last10 = stripped.length >= 10 && stripped.length <= 13 ? stripped.slice(-10) : "";
    return { phoneKey: stripped, last10 };
  }

  public async init(force = false): Promise<void> {
    if (!force && this.isHydrated) return;
    const now = Date.now();
    if (!force && this.lastHydrateAttemptAt > 0 && now - this.lastHydrateAttemptAt < 30_000) {
      return;
    }
    if (this.hydratePromise) return this.hydratePromise;

    this.lastHydrateAttemptAt = now;
    this.hydratePromise = (async () => {
      try {
        const snap = await Promise.race([
          this.getCollection().where("isActive", "==", true).get(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ContactPersona Firestore timeout")), 1200)),
        ]);
        for (const doc of snap.docs) {
          const data = doc.data() as ContactPersonaConfig;
          if (data && data.isActive && data.phoneKey && data.personaInstruction) {
            this.indexInMemory(data);
          }
        }
        this.isHydrated = true;
      } catch {
        // Offline / unconfigured Firestore fallback: operate cleanly on in-memory cache
      } finally {
        this.hydratePromise = null;
      }
    })();

    return this.hydratePromise;
  }

  private indexInMemory(cfg: ContactPersonaConfig): void {
    this.cacheByKey.set(cfg.phoneKey, cfg);
    if (cfg.phoneLast10 && cfg.phoneLast10.length === 10) {
      this.cacheByLast10.set(cfg.phoneLast10, cfg);
    }
  }

  private removeFromMemory(cfg: ContactPersonaConfig): void {
    this.cacheByKey.delete(cfg.phoneKey);
    if (cfg.phoneLast10) {
      this.cacheByLast10.delete(cfg.phoneLast10);
    }
  }

  /**
   * Resolves a phone number, JID, or saved contact name into canonical phoneKey + optional displayName.
   */
  private async resolveTarget(
    targetPhoneOrName: string
  ): Promise<{ phoneKey: string; last10: string; displayName?: string } | null> {
    const raw = String(targetPhoneOrName || "").trim();
    if (!raw) return null;

    const directDigits = raw.replace(/\D/g, "");
    // If raw contains a phone number / JID (>= 7 digits), use digits directly and optionally enrich displayName
    if (directDigits.length >= 7) {
      const norm = this.normalizeTargetDigits(raw);
      let displayName: string | undefined;
      try {
        const contact = await contactsService.findContact(norm.phoneKey);
        if (contact && contact.id !== "temp" && contact.id !== "owner_default") {
          displayName = contact.name;
        }
      } catch {}
      return { ...norm, displayName };
    }

    // Otherwise resolve as a saved contact name
    try {
      const contact = await contactsService.findContact(raw);
      if (contact && contact.id !== "temp" && contact.id !== "owner_default" && contact.phone) {
        const norm = this.normalizeTargetDigits(contact.phone);
        if (norm.phoneKey) {
          return { ...norm, displayName: contact.name };
        }
      }
    } catch {}

    return null;
  }

  /**
   * Sets or updates a custom Boss-mandated persona for any phone number or saved contact.
   */
  public async setPersona(
    targetPhoneOrName: string,
    personaInstruction: string,
    options?: { toneLabel?: string; setBy?: string; displayName?: string }
  ): Promise<{ success: boolean; config?: ContactPersonaConfig; message: string }> {
    await this.init();

    const cleanInstruction = String(personaInstruction || "").trim().slice(0, MAX_INSTRUCTION_LEN);
    if (!cleanInstruction) {
      return {
        success: false,
        message: "⚠️ Boss, batayein ki us number par kaisi baat karni hai (persona/style instruction khali hai).",
      };
    }

    const resolved = await this.resolveTarget(targetPhoneOrName);
    if (!resolved || !resolved.phoneKey) {
      return {
        success: false,
        message: `⚠️ Boss, "${targetPhoneOrName}" ke liye valid mobile number ya saved contact nahi mila. Number ke saath try karein (e.g. 9876543210).`,
      };
    }

    const now = Date.now();
    const id = `persona_${resolved.phoneKey}`;
    const existing = this.cacheByKey.get(resolved.phoneKey);

    const config: ContactPersonaConfig = {
      id,
      phoneKey: resolved.phoneKey,
      phoneLast10: resolved.last10 || undefined,
      displayName: options?.displayName || resolved.displayName || existing?.displayName,
      personaInstruction: cleanInstruction,
      toneLabel: options?.toneLabel?.trim() || existing?.toneLabel,
      isActive: true,
      setBy: options?.setBy || "Boss DK",
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    this.indexInMemory(config);

    try {
      await this.getCollection().doc(id).set(config, { merge: true });
    } catch (e: any) {
      console.warn("[ContactPersona] Firestore save warning (kept in memory):", e?.message || e);
    }

    const label = config.displayName ? `${config.displayName} (+${config.phoneKey})` : `+${config.phoneKey}`;
    return {
      success: true,
      config,
      message: `🎭 *Custom Persona Activated for ${label}!*\n\n• *Style/Persona:* ${config.personaInstruction}\n\n_Ab jab bhi ye number message karega, main bilkul isi persona aur tone me baat karungi, Boss!_ 🫡`,
    };
  }

  /**
   * Retrieves active custom persona for a phone number or JID (if set by Boss).
   */
  public async getPersona(phoneOrJid: string): Promise<ContactPersonaConfig | null> {
    await this.init();
    const { phoneKey, last10 } = this.normalizeTargetDigits(phoneOrJid);
    if (!phoneKey) return null;

    const exact = this.cacheByKey.get(phoneKey);
    if (exact && exact.isActive) return exact;

    if (last10 && last10.length === 10) {
      const byLast10 = this.cacheByLast10.get(last10);
      if (byLast10 && byLast10.isActive) return byLast10;
    }

    return null;
  }

  /**
   * Resolves active custom persona by phone/JID OR fallback contact/display name (handles @lid senders cleanly).
   */
  public async getPersonaForSender(
    phoneOrJid: string,
    fallbackName?: string
  ): Promise<ContactPersonaConfig | null> {
    const byPhone = await this.getPersona(phoneOrJid);
    if (byPhone) return byPhone;

    const cleanName = String(fallbackName || "").trim().toLowerCase();
    if (!cleanName || cleanName === "unknown" || cleanName === "anonymous") {
      return null;
    }

    for (const cfg of this.cacheByKey.values()) {
      if (!cfg.isActive || !cfg.displayName) continue;
      if (cfg.displayName.trim().toLowerCase() === cleanName) {
        return cfg;
      }
    }
    return null;
  }

  /**
   * Removes/resets custom persona for a target number or saved contact.
   */
  public async removePersona(
    targetPhoneOrName: string
  ): Promise<{ success: boolean; message: string }> {
    await this.init();

    const clean = String(targetPhoneOrName || "").trim().toLowerCase();
    if (clean === "all" || clean === "sab" || clean === "saare") {
      const all = Array.from(this.cacheByKey.values());
      this.cacheByKey.clear();
      this.cacheByLast10.clear();
      for (const cfg of all) {
        try {
          await this.getCollection().doc(cfg.id).set({ isActive: false, updatedAt: Date.now() }, { merge: true });
        } catch {}
      }
      return {
        success: true,
        message: `✅ Boss, saare (${all.length}) custom number personas reset kar diye hain. Sab ab normal default behavior par hain.`,
      };
    }

    const resolved = await this.resolveTarget(targetPhoneOrName);
    if (!resolved || !resolved.phoneKey) {
      return {
        success: false,
        message: `⚠️ Boss, "${targetPhoneOrName}" naam ya number ka koi active persona nahi mila.`,
      };
    }

    const existing =
      this.cacheByKey.get(resolved.phoneKey) ||
      (resolved.last10 ? this.cacheByLast10.get(resolved.last10) : undefined);

    if (!existing) {
      return {
        success: false,
        message: `ℹ️ +${resolved.phoneKey} par koi custom persona active nahi tha.`,
      };
    }

    this.removeFromMemory(existing);
    try {
      await this.getCollection().doc(existing.id).set({ isActive: false, updatedAt: Date.now() }, { merge: true });
    } catch {}

    const label = existing.displayName ? `${existing.displayName} (+${existing.phoneKey})` : `+${existing.phoneKey}`;
    return {
      success: true,
      message: `✅ Boss, *${label}* ka custom persona hata diya gaya hai. Ab is number par normal default style me baat hogi.`,
    };
  }

  public async listPersonas(): Promise<ContactPersonaConfig[]> {
    await this.init();
    return Array.from(this.cacheByKey.values())
      .filter((c) => c.isActive)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public resetForTest(): void {
    this.cacheByKey.clear();
    this.cacheByLast10.clear();
    this.isHydrated = false;
    this.lastHydrateAttemptAt = 0;
    this.hydratePromise = null;
  }

  /**
   * Builds a high-priority system instruction override for the LLM when a custom persona is set.
   */
  public buildPersonaPromptOverride(persona: ContactPersonaConfig): string {
    return `🎭 CUSTOM BOSS-ASSIGNED PERSONA FOR THIS NUMBER (SUPREME PRIORITY OVER EVERYTHING ELSE):
- Boss (DK) has explicitly ordered you to talk to this person in this exact persona, character, tone, and speaking style:
  "${persona.personaInstruction}"
${persona.toneLabel ? `- Target Vibe / Tone: ${persona.toneLabel}\n` : ""}- Engage in REAL, natural two-way conversation matching this exact persona right now!
- DO NOT say generic "DK abhi busy hai / Main DK ka assistant hoon / naam aur kaam bata dijiye" boilerplate unless Boss's instruction explicitly asked for it.
- ALWAYS vary your wording naturally across turns and NEVER repeat your earlier replies.
- Keep protecting DK's private passwords, OTPs, bank details, and other people's private numbers.`;
  }
}

export const contactPersonaService = new ContactPersonaService();
