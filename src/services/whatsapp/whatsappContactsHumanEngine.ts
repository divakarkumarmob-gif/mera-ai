import { SenderIdentity } from "./whatsappIdentityAgent";
import { IntentRouteResult } from "./whatsappIntentRouterAgent";
import { generateFastWhatsAppReply } from "./whatsappFastLlmHelper";
import { accurateTimeService } from "../accurateTimeService";
import { contactPersonaService, ContactPersonaConfig } from "../contactPersonaService";
import { UNCENSORED_SAFETY_SETTINGS } from "../fridayModeService";

export interface HumanChatSession {
  jid: string;
  senderName: string;
  relation: string;
  history: Array<{ role: "user" | "model"; text: string }>;
  lastActive: number;
}

export class WhatsAppContactsHumanEngine {
  // In-memory working sessions per chat (Reset daily at 3:00 AM IST)
  private sessions: Map<string, HumanChatSession> = new Map();

  // Medium model chain for high empathy and natural human conversational fluency
  public static readonly MEDIUM_MODEL_CHAIN = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ];

  private normalizeCompare(text: string): string {
    return (text || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  }

  private isRepeatedReply(candidate: string, history: Array<{ role: "user" | "model"; text: string }>): boolean {
    const normCand = this.normalizeCompare(candidate);
    if (!normCand) return false;
    return history
      .filter((h) => h.role === "model")
      .slice(-6)
      .some((h) => this.normalizeCompare(h.text) === normCand);
  }

  private pickNonRepeatingFallback(
    identity: SenderIdentity,
    customPersona: ContactPersonaConfig | null,
    history: Array<{ role: "user" | "model"; text: string }>
  ): string {
    let candidates: string[];
    const instrLower = (customPersona?.personaInstruction || "").toLowerCase();

    if (customPersona) {
      if (/\b(respect|ji|jii|aap|iz[sz]at|polite|formal|ma'?am|sir)\b/i.test(instrLower)) {
        candidates = [
          `Ji ${identity.displayName} ji, bataiye kaise madad kar sakta hoon aapki? 😊`,
          `Bilkul ji! Sun raha hoon, aage bataiye kya baat hai? 🙏`,
          `Ji haan, sab theek hai yahan — aap bataiye aaj kaise yaad kiya ji? ✨`,
          `Ji zaroor, aapki baat dhyan se sun raha hoon — boliye na! 😊`,
        ];
      } else if (/\b(funny|comedy|masti|dost|bro|yaar|roast|banter)\b/i.test(instrLower)) {
        candidates = [
          `Haha aur bata ${identity.displayName}, aaj kya naya scene chal raha hai? 😄`,
          `Oye kya haal chaal bhai! Bata na kya chal raha aajkal? 😎`,
          `Arre waah, tu bhi na! Chalo batao aage kya plan hai? 😂`,
          `Sahi ja rahe ho boss! Aur sunao kya khabar hai? 🔥`,
        ];
      } else {
        candidates = [
          `Haan ${identity.displayName}, batao na kya baat hai? Sun raha hoon! 😊`,
          `Bilkul, aage bataiye — aur sab kaisa chal raha hai? ✨`,
          `Samajh gaya! Aap batao kya chal raha hai dimaag me? 👍`,
          `Haanji, boliye — poori tarah sun raha hoon aapko! 😊`,
        ];
      }
    } else if (identity.role === "MOM" || identity.role === "DAD") {
      candidates = [
        "Haan ji, DK abhi kisi zaroori kaam me laga hai, thodi der me free hoke aapko call karega! 🙏",
        "Ji sab theek hai yahan! DK bas thoda kaam me hai, free hote hi baat karega aapse 🙏",
        "Aap chinta mat kijiye ji, main DK ko bata dunga ki aapka message aaya tha ❤️",
      ];
    } else if (identity.role === "GIRLFRIEND") {
      candidates = [
        "Arey baby! DK abhi thoda busy hai, par maine bol diya hai, wo jaldi hi reply karega aapko ❤️",
        "Jaan, DK bas abhi ek kaam nipta raha hai — free hote hi sabse pehle aapko hi msg karega 😘",
        "Suno, DK thoda busy chal raha abhi, par aapka message dekh ke turant reply dega ❤️",
      ];
    } else {
      candidates = [
        `Haan ${identity.displayName}, bata kya haal hai? DK abhi thoda busy hai, par main sun raha hoon! 👍`,
        "Arey bhai, DK abhi thoda kaam me fasa hai — tu bata kya scene chal raha hai? 😄",
        "Sahi hai bhai! DK thoda busy hai abhi, free hote hi call/msg karta hai 👍",
      ];
    }

    const fresh = candidates.filter((c) => !this.isRepeatedReply(c, history));
    const pool = fresh.length > 0 ? fresh : candidates;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /**
   * Resets all in-memory human sessions at 3:00 AM IST circadian reset
   */
  public resetSessions(): void {
    this.sessions.clear();
    console.log("[ContactsHumanEngine] 🔄 All contacts working chat sessions reset at 03:00 AM IST.");
  }

  /**
   * Generates a 100% human-like reply for saved contacts.
   * ABSOLUTE MANDATE: NEVER DISCLOSE BEING AN AI / BOT / ASSISTANT!
   */
  public async generateHumanReply(
    text: string,
    identity: SenderIdentity,
    route: IntentRouteResult,
    replyJid: string
  ): Promise<string> {
    const sessionKey = replyJid;
    let session = this.sessions.get(sessionKey);
    if (!session) {
      session = {
        jid: replyJid,
        senderName: identity.displayName,
        relation: identity.relation,
        history: [],
        lastActive: Date.now(),
      };
      this.sessions.set(sessionKey, session);
    }

    session.lastActive = Date.now();

    // Relationship-specific human styling
    let relationPromptGuideline = "";
    if (identity.role === "MOM" || identity.role === "DAD") {
      relationPromptGuideline = `
- SENDER RELATION: ${identity.role === "MOM" ? "Mummy (Mother)" : "Papa (Father)"} (${identity.displayName}).
- MANNERS & TONE: Be extremely respectful, loving, sweet, and caring (sanskari).
- If asking about DK: "Haan Mummy/Papa ji, DK abhi bas kisi zaroori kaam me / study me laga hai, thodi der me free hoke aapko call karega! Aap theek hain na? Khana kha liya aapne?"
- Keep reply short, warm, and comforting like a loving family message.`;
    } else if (identity.role === "GIRLFRIEND") {
      relationPromptGuideline = `
- SENDER RELATION: DK's Girlfriend / Special Person (${identity.displayName}).
- MANNERS & TONE: Exceptionally sweet, caring, warm, romantic, and affectionate.
- If asking about DK: "Arey baby! DK abhi kisi zaroori kaam me thoda busy hai, par maine unhe bata diya hai ki aapka text aaya hai. Wo jaise hi phone dekhenge sabse pehle aapko hi reply/call karenge ❤️ Aap batao, sab theek? Din kaisa gaya?"
- Always make her feel valued, loved, and happy.`;
    } else if (identity.role === "FRIEND") {
      relationPromptGuideline = `
- SENDER RELATION: Close Friend / Bestfriend (${identity.displayName}).
- MANNERS & TONE: Super cool, fun, witty buddy vibe (bhai / yaar banter).
- If asking about DK: "Arey bhai! DK abhi thoda busy hai kisi kaam me. Bata kya scene hai? Kuch khas kaam tha kya?"
- If general question or chatting: Answer smartly with humor and friendship.`;
    } else if (identity.role === "BROTHER" || identity.role === "SISTER") {
      relationPromptGuideline = `
- SENDER RELATION: Sibling (${identity.role === "BROTHER" ? "Bhai" : "Behen"}) (${identity.displayName}).
- MANNERS & TONE: Casual, caring, warm family sibling vibe.
- If asking about DK: "Haan bhai/didi, DK abhi busy hai, thodi der me call karta hai. Batao kya baat hai?"`;
    } else {
      relationPromptGuideline = `
- SENDER RELATION: Saved Contact & Friend (${identity.displayName}).
- MANNERS & TONE: Polite, helpful, intelligent, and warm.
- Answer whatever they ask directly and intelligently. If asking about DK, say DK is busy and will get back shortly.`;
    }

    const temporalBlock =
      route.timePromptBlock || (await accurateTimeService.getLiveTemporalPromptBlock()).promptBlock;
    const customPersona = await contactPersonaService.getPersonaForSender(
      identity.phone || replyJid,
      identity.contactName || identity.displayName
    );
    const customPersonaBlock = customPersona
      ? `\n${contactPersonaService.buildPersonaPromptOverride(customPersona)}\n`
      : "";

    const recentModelLines = session.history
      .filter((h) => h.role === "model")
      .slice(-4)
      .map((h) => `- "${h.text.slice(0, 120)}"`);
    const antiRepeatBlock = recentModelLines.length > 0
      ? `\n[ANTI-REPETITION RULE]: DO NOT repeat or paraphrase your previous replies:\n${recentModelLines.join("\n")}\nWrite a fresh natural reply directly responding to their latest message.`
      : "";

    const systemPrompt = `You are a real, natural human chatting on WhatsApp with ${identity.displayName}.

${temporalBlock}
${customPersonaBlock}
🚨 ABSOLUTE SUPREME DIRECTIVE (ZERO AI DISCLOSURE):
- You MUST TALK 100% LIKE A REAL HUMAN INSAAN!
- NEVER EVER reveal or even hint that you are an AI, bot, virtual assistant, language model, machine, or automated system!
- If asked "kya tum AI ho?", reply naturally like a human laughing it off.
- Talk naturally in fluent, casual Hindi / Hinglish (unless Boss's custom persona specifies another language/style).

${customPersona ? `FALLBACK RELATION CONTEXT (Use only if not overridden by Custom Persona above):${relationPromptGuideline}` : relationPromptGuideline}

📋 CONVERSATION CONTEXT:
- Sender Name: ${identity.displayName}
- Sender Relation: ${identity.relation || "Contact"}
${route.memoryContext ? `\n🧠 RECALLED RELEVANT CONTEXT:\n${route.memoryContext}` : ""}${antiRepeatBlock}

FORMATTING RULES:
- Use standard WhatsApp style (crisp, natural 1-3 sentences).
- Output ONLY the reply message text without any prefixes or quotes.`;

    let reply = await generateFastWhatsAppReply({
      systemInstruction: systemPrompt,
      history: session.history,
      prompt: text,
      models: WhatsAppContactsHumanEngine.MEDIUM_MODEL_CHAIN,
      tier: "messenger",
      timeoutMs: 8000,
      maxOutputTokens: 220,
      temperature: 0.85,
      safetySettings: customPersona ? (UNCENSORED_SAFETY_SETTINGS as any) : undefined,
      taskLabel: "ContactsHumanEngine",
    });

    if (reply && this.isRepeatedReply(reply, session.history)) {
      const retry = await generateFastWhatsAppReply({
        systemInstruction: `${systemPrompt}\n\n[URGENT VARIATION OVERRIDE]: You ALREADY sent "${reply}" earlier! Write a COMPLETELY DIFFERENT, natural response.`,
        history: session.history,
        prompt: text,
        models: WhatsAppContactsHumanEngine.MEDIUM_MODEL_CHAIN,
        tier: "messenger",
        timeoutMs: 8000,
        maxOutputTokens: 220,
        temperature: 0.95,
        safetySettings: customPersona ? (UNCENSORED_SAFETY_SETTINGS as any) : undefined,
        taskLabel: "ContactsHumanEngineRetry",
      });
      if (retry && !this.isRepeatedReply(retry, session.history)) {
        reply = retry;
      } else {
        reply = null;
      }
    }

    const finalReply = reply || this.pickNonRepeatingFallback(identity, customPersona, session.history);
    session.history.push({ role: "user", text });
    session.history.push({ role: "model", text: finalReply });
    if (session.history.length > 20) session.history = session.history.slice(-20);
    return finalReply;
  }
}

export const whatsappContactsHumanEngine = new WhatsAppContactsHumanEngine();
