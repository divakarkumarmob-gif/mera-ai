import { SenderIdentity } from "./whatsappIdentityAgent";
import { IntentRouteResult } from "./whatsappIntentRouterAgent";
import { generateFastWhatsAppReply } from "./whatsappFastLlmHelper";
import { accurateTimeService } from "../accurateTimeService";
import { contactPersonaService, ContactPersonaConfig } from "../contactPersonaService";
import { UNCENSORED_SAFETY_SETTINGS } from "../fridayModeService";

export interface UnknownChatSession {
  jid: string;
  senderName: string;
  history: Array<{ role: "user" | "model"; text: string }>;
  lastActive: number;
}

export class WhatsAppUnknownAssistantEngine {
  // In-memory working sessions per unknown chat (Reset daily at 3:00 AM IST)
  private sessions: Map<string, UnknownChatSession> = new Map();

  // Fast/Low tier model chain for high throughput and swift answers
  public static readonly LOW_MODEL_CHAIN = [
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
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
    customPersona: ContactPersonaConfig | null,
    history: Array<{ role: "user" | "model"; text: string }>
  ): string {
    let candidates: string[];
    const instrLower = (customPersona?.personaInstruction || "").toLowerCase();

    if (customPersona) {
      if (/\b(respect|ji|jii|aap|iz[sz]at|polite|formal|ma'?am|sir)\b/i.test(instrLower)) {
        candidates = [
          "Ji bilkul, boliye kaise madad kar sakta hoon aapki ji? 😊",
          "Ji haan, main aapki baat dhyan se sun raha hoon — aage bataiye ji! 🙏",
          "Bilkul sahi ji, aap bataiye kya haal chaal hain aaj? ✨",
          "Ji zaroor, jo bhi kehna ho aaram se bataiye ji! 😊",
        ];
      } else if (/\b(funny|comedy|masti|dost|bro|yaar|roast|banter)\b/i.test(instrLower)) {
        candidates = [
          "Haan bhai batao, kya scene chal raha hai aajkal? 😄",
          "Oye! Badiya chal raha hai sab — tu apna suna kya haal hain? 😎",
          "Hahaha sahi bol raha hai yaar! Aur bata kya chal raha? 😂",
          "Arre bilkul, bolo na kya plan hai aaj ka? 🔥",
        ];
      } else {
        candidates = [
          "Haanji, sun raha hoon — bataiye kya baat hai? 😊",
          "Bilkul, aage bataiye kya chal raha hai? ✨",
          "Samajh gaya! Aap batao kaise help kar sakta hoon? 👍",
          "Ji boliye, main poori tarah aapki baat sun raha hoon! 😊",
        ];
      }
    } else {
      candidates = [
        "Namaste! Main DK ka assistant hoon. DK abhi available nahi hain, par aap apna naam aur kaam bata dijiye, main unko note kara dunga 👍",
        "Ji namaste! DK abhi thoda vyast hain — aap apna message ya sawal yahan likh dijiye, main un tak pahucha dunga ✨",
        "Hello! Main DK ki taraf se dekh raha hoon, bataiye main aapki kya madad kar sakta hoon? 😊",
      ];
    }

    const fresh = candidates.filter((c) => !this.isRepeatedReply(c, history));
    const pool = fresh.length > 0 ? fresh : candidates;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /**
   * Resets all unknown sessions at 3:00 AM IST circadian reset
   */
  public resetSessions(): void {
    this.sessions.clear();
    console.log("[UnknownAssistantEngine] 🔄 All unknown working chat sessions reset at 03:00 AM IST.");
  }

  /**
   * Generates a polite, helpful assistant reply (or Boss-assigned custom persona reply) for unknown/unsaved contacts.
   */
  public async generateAssistantReply(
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
        history: [],
        lastActive: Date.now(),
      };
      this.sessions.set(sessionKey, session);
    }

    session.lastActive = Date.now();

    const temporalBlock =
      route.timePromptBlock || (await accurateTimeService.getLiveTemporalPromptBlock()).promptBlock;
    const customPersona = await contactPersonaService.getPersonaForSender(
      identity.phone || replyJid,
      identity.contactName || identity.displayName
    );

    const recentModelLines = session.history
      .filter((h) => h.role === "model")
      .slice(-4)
      .map((h) => `- "${h.text.slice(0, 120)}"`);
    const antiRepeatBlock = recentModelLines.length > 0
      ? `\n[ANTI-REPETITION RULE]: DO NOT repeat or paraphrase your previous replies:\n${recentModelLines.join("\n")}\nWrite a fresh reply directly responding to their latest message.`
      : "";

    const systemPrompt = customPersona
      ? `You are chatting with ${identity.displayName} on WhatsApp.

${temporalBlock}

${contactPersonaService.buildPersonaPromptOverride(customPersona)}

STRICT PRIVACY BOUNDARIES:
- NEVER reveal DK's personal passwords, bank details, OTPs, home address, or other people's personal phone numbers.
${antiRepeatBlock}

STYLE & TONE:
- Fully stay in Boss's assigned persona above and have a real, flowing two-way conversation.
- Keep WhatsApp replies crisp and natural (1-3 sentences unless the persona calls for otherwise).
- Output ONLY the reply message text.`
      : `You are replying to an incoming WhatsApp message from an unsaved/unknown number on Divakar's (DK) account.

${temporalBlock}

ROLE & PERSONA:
- Your identity: "DK ka Assistant" (Divakar's smart, courteous executive assistant).
- You are answering on DK's WhatsApp because DK is occupied right now.
- Your goal: Be very polite, respectful, and genuinely helpful. Answer their questions and resolve their problems efficiently.

STRICT PRIVACY & SECURITY BOUNDARIES:
- NEVER reveal DK's personal passwords, bank details, home address, or personal contact numbers of other people.
- NEVER discuss DK's girlfriend, relationships, or private secrets.
- If they ask general knowledge, studies, tech, or business questions: Give clear, smart, helpful answers.
- If they need to reach DK directly: Tell them you will note down their name and query and pass it to DK as soon as he is available.
${antiRepeatBlock}

STYLE & TONE:
- Fluent, polite Hindi / Hinglish.
- Professional, welcoming, and concise (max 2-3 short sentences).
- Use *bold* for key terms.
- Output ONLY the reply message text.`;

    let reply = await generateFastWhatsAppReply({
      systemInstruction: systemPrompt,
      history: session.history,
      prompt: text,
      models: WhatsAppUnknownAssistantEngine.LOW_MODEL_CHAIN,
      tier: customPersona ? "messenger" : "intent",
      timeoutMs: 8000,
      maxOutputTokens: 200,
      temperature: customPersona ? 0.85 : 0.72,
      safetySettings: customPersona ? (UNCENSORED_SAFETY_SETTINGS as any) : undefined,
      taskLabel: "UnknownAssistantEngine",
    });

    if (reply && this.isRepeatedReply(reply, session.history)) {
      const retry = await generateFastWhatsAppReply({
        systemInstruction: `${systemPrompt}\n\n[URGENT VARIATION OVERRIDE]: You ALREADY sent "${reply}" earlier! Write a COMPLETELY DIFFERENT, fresh response.`,
        history: session.history,
        prompt: text,
        models: WhatsAppUnknownAssistantEngine.LOW_MODEL_CHAIN,
        tier: customPersona ? "messenger" : "intent",
        timeoutMs: 8000,
        maxOutputTokens: 200,
        temperature: 0.92,
        safetySettings: customPersona ? (UNCENSORED_SAFETY_SETTINGS as any) : undefined,
        taskLabel: "UnknownAssistantEngineRetry",
      });
      if (retry && !this.isRepeatedReply(retry, session.history)) {
        reply = retry;
      } else {
        reply = null;
      }
    }

    const finalReply = reply || this.pickNonRepeatingFallback(customPersona, session.history);
    session.history.push({ role: "user", text });
    session.history.push({ role: "model", text: finalReply });
    if (session.history.length > 15) session.history = session.history.slice(-15);
    return finalReply;
  }
}

export const whatsappUnknownAssistantEngine = new WhatsAppUnknownAssistantEngine();
