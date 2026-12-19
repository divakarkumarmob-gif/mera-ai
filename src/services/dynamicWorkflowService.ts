import { db } from "./firebaseAdmin";
import { accurateTimeService } from "./accurateTimeService";

export interface CustomWorkflow {
  id: string;
  name: string;
  triggerPhrases: string[];
  instructionPrompt: string;
  scheduleTime?: string;
  frequency?: string;
  cronTaskId?: string;
  createdVia?: string;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

const WORKFLOW_COLLECTION = "customWorkflows";
const META_TOOL_NAMES = new Set([
  "save_custom_workflow",
  "delete_custom_workflow",
  "run_dynamic_workflow",
  "submit_self_code_upgrade",
]);

function normalizeId(name: string): string {
  return (
    "wf_" +
    name
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f]+/gi, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48)
  );
}

class DynamicWorkflowService {
  private cache = new Map<string, CustomWorkflow>();
  private isHydrated = false;
  private hydratePromise: Promise<void> | null = null;

  private getCol() {
    return db.collection(WORKFLOW_COLLECTION);
  }

  public async ensureHydrated(): Promise<void> {
    if (this.isHydrated) return;
    if (this.hydratePromise) return this.hydratePromise;

    this.hydratePromise = (async () => {
      try {
        if (db) {
          const snap = await this.getCol().where("isActive", "==", true).get();
          for (const d of snap.docs) {
            const wf = { id: d.id, ...(d.data() as any) } as CustomWorkflow;
            this.cache.set(wf.id, wf);
          }
        }
      } catch (e: any) {
        console.warn("[DynamicWorkflowService] Hydration warning (using memory cache):", e?.message || e);
      }
      this.isHydrated = true;
    })();

    return this.hydratePromise;
  }

  /**
   * Saves or updates a Boss-defined multi-step workflow (and optionally schedules it daily/recurring).
   */
  public async saveWorkflow(opts: {
    name: string;
    instructionPrompt: string;
    triggerPhrases?: string[];
    scheduleTime?: string;
    frequency?: string;
    createdVia?: string;
  }): Promise<{ success: boolean; workflow: CustomWorkflow; scheduleMessage?: string; message: string }> {
    await this.ensureHydrated();
    const cleanName = (opts.name || "Custom Workflow").trim();
    const cleanPrompt = (opts.instructionPrompt || "").trim();
    if (!cleanPrompt) {
      throw new Error("instructionPrompt is required to save a custom workflow.");
    }

    const id = normalizeId(cleanName) || `wf_${Date.now()}`;
    const existing = this.cache.get(id);
    const triggers = Array.from(
      new Set(
        [cleanName, ...(opts.triggerPhrases || [])]
          .map((t) => String(t || "").trim())
          .filter(Boolean)
      )
    );

    let cronTaskId = existing?.cronTaskId;
    let scheduleMessage: string | undefined;

    if (opts.scheduleTime && opts.scheduleTime.trim()) {
      const { scheduledAutomationService } = await import("./scheduledAutomationService");
      if (cronTaskId) {
        await scheduledAutomationService.cancelAutomation(cronTaskId).catch(() => {});
      }
      const cronRes = await scheduledAutomationService.createCronTask({
        title: `Workflow: ${cleanName}`,
        timeString: opts.scheduleTime.trim(),
        frequency: opts.frequency || "daily",
        actionType: "ai_workflow",
        messageBody: cleanPrompt,
      });
      if (cronRes.success && cronRes.task) {
        cronTaskId = cronRes.task.id;
        scheduleMessage = cronRes.message;
      } else {
        scheduleMessage = cronRes.message;
      }
    }

    const nowMs = Date.now();
    const wf: CustomWorkflow = {
      id,
      name: cleanName,
      triggerPhrases: triggers,
      instructionPrompt: cleanPrompt,
      scheduleTime: opts.scheduleTime?.trim() || existing?.scheduleTime,
      frequency: opts.frequency?.trim() || existing?.frequency,
      cronTaskId,
      createdVia: opts.createdVia || "chat",
      isActive: true,
      createdAt: existing?.createdAt || nowMs,
      updatedAt: nowMs,
    };

    this.cache.set(id, wf);
    try {
      if (db) await this.getCol().doc(id).set(wf, { merge: true });
    } catch (e: any) {
      console.warn("[DynamicWorkflowService] Persist warning:", e?.message || e);
    }

    return {
      success: true,
      workflow: wf,
      scheduleMessage,
      message: [
        `✅ *Custom Workflow Saved:* "${wf.name}"`,
        `• *Triggers:* ${wf.triggerPhrases.join(", ")}`,
        `• *Steps:* ${wf.instructionPrompt}`,
        scheduleMessage ? `• *Schedule:* ${scheduleMessage}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  public async listWorkflows(): Promise<CustomWorkflow[]> {
    await this.ensureHydrated();
    return Array.from(this.cache.values()).filter((w) => w.isActive);
  }

  public async findMatchingWorkflow(nameOrTrigger: string): Promise<CustomWorkflow | null> {
    await this.ensureHydrated();
    const q = (nameOrTrigger || "").toLowerCase().trim();
    if (!q) return null;

    for (const wf of this.cache.values()) {
      if (!wf.isActive) continue;
      if (wf.id.toLowerCase() === q || wf.name.toLowerCase() === q) return wf;
      if (wf.triggerPhrases.some((tp) => tp.toLowerCase() === q || q.includes(tp.toLowerCase()))) {
        return wf;
      }
    }
    for (const wf of this.cache.values()) {
      if (!wf.isActive) continue;
      if (wf.name.toLowerCase().includes(q) || q.includes(wf.name.toLowerCase())) return wf;
    }
    return null;
  }

  public async deleteWorkflow(nameOrId: string): Promise<{ success: boolean; message: string }> {
    await this.ensureHydrated();
    const wf = await this.findMatchingWorkflow(nameOrId);
    if (!wf) {
      return { success: false, message: `Koi custom workflow "${nameOrId}" nahi mila.` };
    }

    wf.isActive = false;
    wf.updatedAt = Date.now();
    this.cache.delete(wf.id);

    if (wf.cronTaskId) {
      const { scheduledAutomationService } = await import("./scheduledAutomationService");
      await scheduledAutomationService.cancelAutomation(wf.cronTaskId).catch(() => {});
    }

    try {
      if (db) await this.getCol().doc(wf.id).set({ isActive: false, updatedAt: Date.now() }, { merge: true });
    } catch {}

    return { success: true, message: `🗑️ Custom workflow "${wf.name}" delete kar diya gaya.` };
  }

  /**
   * Compiles saved custom workflows into WhatsApp/Telegram Boss system instructions.
   */
  public async compileWorkflowsPrompt(): Promise<string> {
    const list = await this.listWorkflows();
    if (list.length === 0) return "";
    const lines = list.map(
      (w, idx) =>
        `${idx + 1}. "${w.name}" (Triggers: ${w.triggerPhrases.join(" / ")}) -> Execute via 'run_dynamic_workflow': ${w.instructionPrompt}`
    );
    return `\n⚙️ BOSS'S CUSTOM SAVED WORKFLOWS (Execute immediately via 'run_dynamic_workflow' when Boss says any trigger):\n${lines.join("\n")}\n`;
  }

  /**
   * Executes ANY arbitrary multi-step Boss instruction dynamically using Gemini + Friday's full toolset.
   * Requires zero code modifications when Boss invents new digests, checks, or combinations on WhatsApp/TG.
   */
  public async runInstruction(
    instructionPrompt: string,
    ctx?: {
      channel?: "whatsapp" | "telegram";
      chatId?: string | number;
      senderName?: string;
    }
  ): Promise<{ success: boolean; output: string; toolsExecuted: string[] }> {
    const cleanInstruction = (instructionPrompt || "").trim();
    if (!cleanInstruction) {
      return { success: false, output: "Empty workflow instruction.", toolsExecuted: [] };
    }

    const { geminiKeyPoolService } = await import("./geminiKeyPoolService");
    const { BOSS_ECOSYSTEM_TOOL_DECLARATIONS, semanticIntentEngine } = await import("./semanticIntentEngine");
    const { publicAppNewsService } = await import("./publicAppNewsService");

    if (!geminiKeyPoolService.hasAvailableKey()) {
      return {
        success: false,
        output: `⚠️ Gemini API key abhi unavailable hai, isliye dynamic workflow "${cleanInstruction}" run nahi ho paya.`,
        toolsExecuted: [],
      };
    }

    const ist = await accurateTimeService.getAccurateDateTime("Asia/Kolkata");
    const prefs = await publicAppNewsService.getPreferences().catch(() => ({
      defaultLocations: [],
      resolvedSlugs: {},
      updatedAt: "",
    }));

    const executionTools = BOSS_ECOSYSTEM_TOOL_DECLARATIONS.filter(
      (d) => d?.name && !META_TOOL_NAMES.has(d.name)
    );

    const systemInstruction = `You are FRIDAY's Autonomous Dynamic Workflow Executor for DK Boss.
CURRENT TIME (IST): ${ist.currentTime} | DATE: ${ist.currentDate} | DAY: ${ist.dayOfWeek} | Timezone: Asia/Kolkata.
SAVED DEFAULT NEWS LOCATIONS: ${prefs.defaultLocations.length > 0 ? prefs.defaultLocations.join(", ") : "None (Default: Patna / India)"}.

GOAL:
Execute the Boss's instruction completely by calling ALL required live tools (weather, news, Public App utilities, morning brief, meetings, inbox, WhatsApp messages, cricket, trains, etc.).
Never invent or guess live data — always call the appropriate tools first, then arrange the verified outputs cleanly in crisp Hinglish formatted for WhatsApp/Telegram mobile reading with explicit Source Stamps where applicable.`;

    const contents: any[] = [
      {
        role: "user",
        parts: [{ text: `Execute this Boss workflow right now:\n${cleanInstruction}` }],
      },
    ];

    const toolsExecuted: string[] = [];
    const modelChain = ["gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite"];
    const allocation = geminiKeyPoolService.getOptimalClient({ priority: "boss" });

    for (let round = 0; round < 6; round++) {
      let response: any = null;
      for (const model of modelChain) {
        try {
          response = await allocation.client.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction,
              tools: [{ functionDeclarations: executionTools }],
              temperature: 0.3,
            },
          });
          if (response) break;
        } catch (err: any) {
          console.warn(`[DynamicWorkflow] Model ${model} error:`, err?.message || err);
        }
      }

      if (!response) break;

      const candidate = response.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const fnCalls = parts.filter((p: any) => Boolean(p.functionCall));

      if (fnCalls.length === 0) {
        const text = (response.text || parts.map((p: any) => p.text || "").join("")).trim();
        if (text) {
          return { success: true, output: text, toolsExecuted };
        }
        break;
      }

      contents.push({ role: "model", parts });

      const fnResponseParts: any[] = [];
      for (const part of fnCalls) {
        const fc = part.functionCall;
        const name = String(fc?.name || "");
        const args = fc?.args || {};
        toolsExecuted.push(name);

        let toolResult: any;
        try {
          toolResult = await semanticIntentEngine.executeTool(name, args, {
            channel: ctx?.channel || "whatsapp",
            senderName: ctx?.senderName || "Boss DK",
            chatId: ctx?.chatId || process.env.OWNER_WHATSAPP_NUMBER || "boss",
            isOwner: true,
          });
        } catch (toolErr: any) {
          toolResult = { success: false, error: toolErr?.message || String(toolErr) };
        }

        fnResponseParts.push({
          functionResponse: {
            name,
            response: { result: toolResult },
          },
        });
      }

      contents.push({ role: "user", parts: fnResponseParts });
    }

    return {
      success: toolsExecuted.length > 0,
      output:
        toolsExecuted.length > 0
          ? `✅ Workflow executed (${toolsExecuted.join(", ")}), par final summary generate nahi ho saka.`
          : `⚠️ Workflow "${cleanInstruction}" execute nahi ho saka.`,
      toolsExecuted,
    };
  }

  public resetCacheForTests(): void {
    this.cache.clear();
    this.isHydrated = false;
    this.hydratePromise = null;
  }
}

export const dynamicWorkflowService = new DynamicWorkflowService();
