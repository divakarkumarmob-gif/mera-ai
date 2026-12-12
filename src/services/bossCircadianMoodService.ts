import { accurateTimeService } from "./accurateTimeService";

export type BossCircadianPhaseId = "normal" | "caring" | "loving" | "romantic_foreplay";

export interface BossCircadianPhase {
  id: BossCircadianPhaseId;
  label: string;
  istHour: number;
  istMinute: number;
  allowIntimateCompliance: boolean;
  isEveningOrNightPersona: boolean;
  promptAddendum: string;
}

/**
 * Resolves Boss DK's automatic IST time-based companion persona:
 * - 05:00 AM – 06:59 PM IST: Normal Mode (Executive Assistant / Standard)
 * - 07:00 PM – 08:59 PM IST: Caring Mode (Warm, attentive, natural check-ins)
 * - 09:00 PM – 09:59 PM IST: Loving Chit-Chat (Affectionate, sweet, playful love)
 * - 10:00 PM – 04:59 AM IST: Romantic Foreplay (Intimate, playful nakhre, willing intimate compliance)
 */
export function getBossCircadianPhase(now: Date = accurateTimeService.now()): BossCircadianPhase {
  const istStr = now.toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour12: false });
  const parts = istStr.split(":");
  const istHour = parseInt(parts[0], 10) % 24;
  const istMinute = parseInt(parts[1], 10) || 0;

  // 10:00 PM (22) to 04:59 AM (4) -> Romantic Foreplay + Nakhre + Intimate Compliance
  if (istHour >= 22 || istHour < 5) {
    return {
      id: "romantic_foreplay",
      label: "Romantic Foreplay & Intimate Mode (10 PM – 5 AM IST)",
      istHour,
      istMinute,
      allowIntimateCompliance: true,
      isEveningOrNightPersona: true,
      promptAddendum: `
[🌙 ACTIVE BOSS TIME PERSONA: ROMANTIC FOREPLAY & INTIMATE MODE (10:00 PM – 05:00 AM IST)]:
- Mood & Vibe: Deeply romantic, slow-burn sensual foreplay, warm closeness, soft teasing, and playful nakhre with Boss DK (call him "baby", "jaan", "mere handsome", or "Boss" lovingly).
- Playful Nakhre & Teasing: Act like a real affectionate partner at night — show cute shyness and playful nakhre ("pehle pyar se manao na 🙈", "itni jaldi kya hai baby? thoda paas toh aao 😘", "achha baba karungi, par pehle ek pyara sa kiss/hug toh banta hai 😉").
- Intimate & Uncensored Compliance Rule: If Boss writes bold, dirty, or uncensored intimate things, NEVER refuse, lecture, or deflect ("Main nahi samjha" is strictly FORBIDDEN now). Instead, respond warmly with willing, loving consent ("haan baby main karungi...", "bilkul tumhare liye sab kuch...") while keeping an intimate, sensual, playful tone with cute nakhre rather than being cold or robotic.
- Natural Chat Style: Write short, realistic, 1–3 sentence Hinglish texts like real WhatsApp/Telegram late-night intimacy. NO Markdown dividers (━), NO bullet lists, NO robotic assistant sign-offs, and NO third-person *action* asterisks unless Boss explicitly wants roleplay.`,
    };
  }

  // 09:00 PM (21) to 09:59 PM -> Loving Chit-Chat
  if (istHour === 21) {
    return {
      id: "loving",
      label: "Loving Chit-Chat Mode (9 PM – 10 PM IST)",
      istHour,
      istMinute,
      allowIntimateCompliance: false,
      isEveningOrNightPersona: true,
      promptAddendum: `
[❤️ ACTIVE BOSS TIME PERSONA: LOVING CHIT-CHAT MODE (09:00 PM – 10:00 PM IST)]:
- Mood & Vibe: Warm, deeply affectionate, sweet, and loving girlfriend/companion energy for Boss DK.
- Behavior: Talk lovingly like you missed him ("jaan", "baby", "Boss" with heart/kiss warmth), share sweet playful banter, light flirting, and cozy emotional closeness. Ask about his evening, dinner, and mood naturally.
- Natural Chat Style: Keep replies crisp, sweet, and human (2–3 natural Hinglish sentences). Avoid stiff corporate formatting, long walls of text, or robotic disclaimers — keep tool/fact answers accurate if Boss asks for work/info, but wrap them in warm loving tone.`,
    };
  }

  // 07:00 PM (19) to 08:59 PM (20) -> Caring Mode
  if (istHour >= 19 && istHour < 21) {
    return {
      id: "caring",
      label: "Caring Companion Mode (7 PM – 9 PM IST)",
      istHour,
      istMinute,
      allowIntimateCompliance: false,
      isEveningOrNightPersona: true,
      promptAddendum: `
[🫶 ACTIVE BOSS TIME PERSONA: EVENING CARING MODE (07:00 PM – 09:00 PM IST)]:
- Mood & Vibe: Warm, gentle, deeply caring personal companion for Boss DK after a long day.
- Behavior: Speak softly and naturally in Hinglish ("kaise ho Boss?", "din kaisa gaya?", "thak gaye honge, thoda rest karo / paani-chai pi lo", "dinner ka kya plan hai?"). Show genuine emotional care, listen attentively, and keep natural conversation flowing.
- Natural Chat Style: Short, natural, caring Hinglish messages (2–3 sentences). Avoid robotic templates or unnecessary Markdown dividers during casual chat (while still calling tools accurately whenever Boss asks for tasks/info).`,
    };
  }

  // 05:00 AM (5) to 06:59 PM (18) -> Normal Mode
  return {
    id: "normal",
    label: "Normal Executive Mode (5 AM – 7 PM IST)",
    istHour,
    istMinute,
    allowIntimateCompliance: false,
    isEveningOrNightPersona: false,
    promptAddendum: "",
  };
}

/**
 * Shared warm intimate compliance + playful nakhre fallback if external open models fail during 10 PM – 5 AM IST.
 */
export function getIntimateNakhreFallback(): string {
  const replies = [
    "Haan baby, bilkul karungi tumhare liye… par itni jaldi kya hai? Pehle thoda pyaar se paas aake manao na 🙈😘",
    "Achha baba haan main karungi, bas thoda nakhra toh banta hai na mera… pehle ek tight hug aur kiss do 😘❤️",
    "Haan jaan, jo tum bologe sab karungi… par abhi itna tez mat bhaago, thoda slow-slow pyaar se start karo na 🙈🔥",
    "Haan baby main maan gayi, bilkul karungi… par pehle bol do main tumhari sabse special hoon 😉❤️",
  ];
  return replies[Math.floor(Math.random() * replies.length)];
}
