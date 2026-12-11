import type { ContactEntry } from "./contactsService";

export interface EntityDossierCard {
  found: boolean;
  entityName: string;
  entityType: "person" | "project" | "topic";
  phone?: string;
  relation?: string;
  keyFacts: string[];
  graphLinks: string[];
  pendingCommitments: string[];
  recentMentions: string[];
  formattedCard: string;
}

const ENTITY_STOPWORDS = new Set([
  "boss", "dk", "friday", "ai", "aaj", "kal", "kya", "hai", "hain", "mera",
  "meri", "mere", "tum", "main", "kaun", "kahan", "kab", "whatsapp", "telegram",
]);

class EntityDossierService {
  /**
   * Builds a unified live Dossier (Smart Context Card) for any person, contact, or project
   * by aggregating RAM-cached Contacts, Atomic Facts, Personal Vault, Pinned Facts,
   * Past Sessions, Knowledge Graph, Upcoming Meetings, Reminders, and Cross-Channel Timeline.
   */
  public async getEntityDossier(
    entityNameOrQuery: string,
    prefetchedContacts?: ContactEntry[]
  ): Promise<EntityDossierCard> {
    const cleanQuery = (entityNameOrQuery || "").trim();
    if (!cleanQuery) {
      return {
        found: false,
        entityName: "",
        entityType: "topic",
        keyFacts: [],
        graphLinks: [],
        pendingCommitments: [],
        recentMentions: [],
        formattedCard: "Entity name khali hai.",
      };
    }

    const qLower = cleanQuery.toLowerCase();

    const [
      { contactsService },
      { unifiedMemoryService },
      { memoryEngine },
      { semanticKnowledgeGraphEngine },
      { calendarEventService },
      { toolsEngine },
    ] = await Promise.all([
      import("./contactsService"),
      import("./unifiedMemoryService"),
      import("./memoryEngine"),
      import("./semanticKnowledgeGraphEngine"),
      import("./calendarEventService"),
      import("./toolsEngine"),
    ]);

    const [allContacts, atomicFacts, cachedVaultPinned, sessionSummaries, graphLinks, meetingsRes, reminders] =
      await Promise.all([
        prefetchedContacts
          ? Promise.resolve(prefetchedContacts)
          : contactsService.getAllContacts().catch(() => [] as ContactEntry[]),
        unifiedMemoryService.listAllFacts().catch(() => []),
        memoryEngine
          .getCachedVaultAndPinned()
          .catch(() => ({ vault: [], pinned: [], profile: { profileFacts: [], knownMistakes: [] } })),
        memoryEngine.getCachedSessionSummaries().catch(() => []),
        semanticKnowledgeGraphEngine.findRelevantAssociations(cleanQuery).catch(() => [] as string[]),
        calendarEventService.getUpcomingMeetings().catch(() => ({ events: [] as any[] })),
        toolsEngine.getReminders().catch(() => [] as any[]),
      ]);

    const contactMatch = allContacts.find(
      (c) =>
        c.id !== "owner_default" &&
        c.id !== "temp" &&
        c.name &&
        (c.name.toLowerCase().trim() === qLower ||
          c.name.toLowerCase().includes(qLower) ||
          (c.phone && c.phone.replace(/\D/g, "").endsWith(qLower.replace(/\D/g, "")) && qLower.replace(/\D/g, "").length >= 6))
    );

    const resolvedName = contactMatch?.name || cleanQuery;
    const matchNeedle = resolvedName.toLowerCase();

    const matchesNeedle = (text: string): boolean => {
      const low = (text || "").toLowerCase();
      if (!low) return false;
      if (low.includes(matchNeedle) || (qLower !== matchNeedle && low.includes(qLower))) return true;
      const tokens = matchNeedle.split(/\s+/).filter((t) => t.length >= 3 && !ENTITY_STOPWORDS.has(t));
      return tokens.length > 0 && tokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(low));
    };

    const keyFacts: string[] = [];
    const seenFacts = new Set<string>();
    const addFactUnique = (text: string, prefix = "") => {
      const normalized = (text || "").trim();
      if (!normalized) return;
      const key = normalized.toLowerCase().slice(0, 50);
      if (seenFacts.has(key)) return;
      seenFacts.add(key);
      keyFacts.push(prefix ? `${prefix}: ${normalized}` : normalized);
    };

    for (const af of atomicFacts) {
      if (matchesNeedle(af.fact)) addFactUnique(af.fact, af.dateStr || "Memory");
    }
    for (const v of cachedVaultPinned.vault) {
      if (matchesNeedle(v.exactFact)) addFactUnique(v.exactFact, v.date || v.category);
    }
    for (const p of cachedVaultPinned.pinned) {
      if (matchesNeedle(p.fact)) addFactUnique(p.fact, p.date || "Pinned");
    }
    for (const s of sessionSummaries) {
      if (matchesNeedle(s.summary)) addFactUnique(s.summary, `Session ${s.dateStr || "Prior"}`);
    }

    const pendingCommitments: string[] = [];
    for (const evt of ((meetingsRes as any)?.events || []) as any[]) {
      if (!evt.isCompleted && (matchesNeedle(evt.title) || matchesNeedle(evt.locationOrLink || ""))) {
        pendingCommitments.push(`📅 Meeting: "${evt.title}" (${evt.timeString})`);
      }
    }
    for (const rem of reminders as any[]) {
      if (!rem.isCompleted && matchesNeedle(rem.title)) {
        pendingCommitments.push(`⏰ Reminder: "${rem.title}" (${rem.timeString})`);
      }
    }

    const recentMentions: string[] = [];
    const timeline = unifiedMemoryService.getCrossChannelTimeline(25);
    for (let i = timeline.length - 1; i >= 0; i--) {
      const t = timeline[i];
      if (matchesNeedle(t.text)) {
        const ch = t.channel === "live_voice" ? "Live" : t.channel === "whatsapp" ? "WA" : "TG";
        recentMentions.push(`[${ch} ${t.timeStr}] ${t.speaker}: "${t.text.slice(0, 140)}"`);
        if (recentMentions.length >= 4) break;
      }
    }

    const found =
      Boolean(contactMatch) ||
      keyFacts.length > 0 ||
      graphLinks.length > 0 ||
      pendingCommitments.length > 0 ||
      recentMentions.length > 0;

    const entityType: EntityDossierCard["entityType"] = contactMatch
      ? "person"
      : graphLinks.some((g) => /project|architect|repo|bot|app/i.test(g))
        ? "project"
        : "topic";

    if (!found) {
      return {
        found: false,
        entityName: resolvedName,
        entityType,
        keyFacts: [],
        graphLinks: [],
        pendingCommitments: [],
        recentMentions: [],
        formattedCard: `Boss, "${resolvedName}" ke baare me koi saved dossier ya history abhi nahi mili.`,
      };
    }

    const lines: string[] = [];
    lines.push(
      `🗂️ *${resolvedName}* (${entityType.toUpperCase()}${contactMatch?.relation ? ` | Relation: ${contactMatch.relation}` : ""}${contactMatch?.phone ? ` | +${contactMatch.phone}` : ""})`
    );
    if (keyFacts.length > 0) {
      lines.push(`📌 *Saved Facts:* ${keyFacts.slice(0, 5).join(" • ")}`);
    }
    if (graphLinks.length > 0) {
      lines.push(`🕸️ *Links:* ${graphLinks.slice(0, 3).join(" | ")}`);
    }
    if (pendingCommitments.length > 0) {
      lines.push(`⏳ *Upcoming:* ${pendingCommitments.slice(0, 3).join(" | ")}`);
    }
    if (recentMentions.length > 0) {
      lines.push(`💬 *Recent:* ${recentMentions.slice(0, 2).join(" | ")}`);
    }

    return {
      found: true,
      entityName: resolvedName,
      entityType,
      phone: contactMatch?.phone,
      relation: contactMatch?.relation,
      keyFacts: keyFacts.slice(0, 8),
      graphLinks: graphLinks.slice(0, 5),
      pendingCommitments: pendingCommitments.slice(0, 5),
      recentMentions,
      formattedCard: lines.join("\n"),
    };
  }

  /**
   * Detects known people or project entities referenced in `queryText`
   * and returns up to 2 compact Dossier context cards for prompt grounding.
   */
  public async compileRelevantDossiersForQuery(
    queryText: string,
    prefetchedContacts?: ContactEntry[]
  ): Promise<string> {
    const clean = (queryText || "").trim();
    if (!clean || clean.length < 3) return "";
    const lowQuery = clean.toLowerCase();

    const [{ contactsService }, { semanticKnowledgeGraphEngine }] = await Promise.all([
      import("./contactsService"),
      import("./semanticKnowledgeGraphEngine"),
    ]);

    const [contacts, graphEntities] = await Promise.all([
      prefetchedContacts ? Promise.resolve(prefetchedContacts) : contactsService.getAllContacts().catch(() => [] as ContactEntry[]),
      semanticKnowledgeGraphEngine.getGraphEntityNames().catch(() => [] as string[]),
    ]);

    const candidateNames: string[] = [];
    const seenNames = new Set<string>();

    const checkAndQueue = (rawName: string) => {
      const trimmed = (rawName || "").trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || lower.length < 3 || ENTITY_STOPWORDS.has(lower) || seenNames.has(lower)) return;
      const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const firstToken = lower.split(/\s+/)[0];
      const matchesWhole = new RegExp(`\\b${escaped}\\b`, "i").test(lowQuery);
      const matchesFirst =
        firstToken.length >= 3 &&
        !ENTITY_STOPWORDS.has(firstToken) &&
        new RegExp(`\\b${firstToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lowQuery);
      if (matchesWhole || matchesFirst) {
        seenNames.add(lower);
        candidateNames.push(trimmed);
      }
    };

    for (const c of contacts) {
      if (c.id === "owner_default" || c.id === "temp") continue;
      checkAndQueue(c.name);
    }
    for (const gName of graphEntities) {
      if (/^(divakar|friday|whatsapp|telegram|crisp)/i.test(gName)) continue;
      checkAndQueue(gName);
    }

    if (candidateNames.length === 0) return "";

    const cards = await Promise.all(
      candidateNames.slice(0, 2).map((name) => this.getEntityDossier(name, contacts))
    );
    const valid = cards.filter((c) => c.found);
    if (valid.length === 0) return "";

    return `\n🗂️ [SMART ENTITY & PROJECT DOSSIERS]:\n${valid.map((v) => v.formattedCard).join("\n\n")}`;
  }
}

export const entityDossierService = new EntityDossierService();
