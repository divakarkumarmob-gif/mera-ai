import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { dynamicWorkflowService } from "../src/services/dynamicWorkflowService";
import { scheduledAutomationService } from "../src/services/scheduledAutomationService";
import { semanticIntentEngine } from "../src/services/semanticIntentEngine";

describe("DynamicWorkflowService — WhatsApp/Telegram Self-Programming Engine", () => {
  beforeEach(() => {
    dynamicWorkflowService.resetCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves, lists, matches by trigger, compiles prompt, and deletes a custom workflow", async () => {
    const saveRes = await dynamicWorkflowService.saveWorkflow({
      name: "market check",
      triggerPhrases: ["market check", "rate batao"],
      instructionPrompt: "Patna petrol rate, gold rate, and mandi potato price fetch karke concise summary do",
      createdVia: "whatsapp",
    });

    expect(saveRes.success).toBe(true);
    expect(saveRes.workflow.name).toBe("market check");

    const list = await dynamicWorkflowService.listWorkflows();
    expect(list).toHaveLength(1);

    const matched = await dynamicWorkflowService.findMatchingWorkflow("rate batao bhai");
    expect(matched?.name).toBe("market check");

    const prompt = await dynamicWorkflowService.compileWorkflowsPrompt();
    expect(prompt).toContain("market check");
    expect(prompt).toContain("run_dynamic_workflow");

    const delRes = await dynamicWorkflowService.deleteWorkflow("market check");
    expect(delRes.success).toBe(true);
    expect(await dynamicWorkflowService.listWorkflows()).toHaveLength(0);
  });

  it("creates an ai_workflow cron task when scheduleTime is provided", async () => {
    const cronSpy = vi.spyOn(scheduledAutomationService, "createCronTask").mockResolvedValue({
      success: true,
      message: "Scheduled daily 07:00 PM IST",
      task: {
        id: "cron_wf_test",
        type: "recurring_cron",
        title: "Workflow: evening pulse",
        targetHour: 19,
        targetMinute: 0,
        timeString: "7:00 PM",
        frequency: "daily",
        actionType: "ai_workflow",
        messageBody: "Fetch Patna news and unread WhatsApp summary",
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });

    const res = await dynamicWorkflowService.saveWorkflow({
      name: "evening pulse",
      instructionPrompt: "Fetch Patna news and unread WhatsApp summary",
      scheduleTime: "07:00 PM",
      frequency: "daily",
    });

    expect(cronSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "ai_workflow",
        timeString: "07:00 PM",
        frequency: "daily",
      })
    );
    expect(res.workflow.cronTaskId).toBe("cron_wf_test");
  });

  it("executes save_custom_workflow, list_custom_workflows, and run_dynamic_workflow via semanticIntentEngine", async () => {
    const runSpy = vi.spyOn(dynamicWorkflowService, "runInstruction").mockResolvedValue({
      success: true,
      output: "⛽ Petrol ₹105.50 | 🪙 Gold ₹1,25,990 (Source: Public App)",
      toolsExecuted: ["get_public_app_utility"],
    });

    const ctx = {
      channel: "telegram" as const,
      senderName: "Boss DK",
      chatId: "12345",
      isOwner: true,
    };

    await semanticIntentEngine.executeTool(
      "save_custom_workflow",
      {
        name: "patna rates",
        instructionPrompt: "Fetch Patna petrol and gold rates",
        triggerPhrases: ["patna rates"],
      },
      ctx
    );

    const listRes = await semanticIntentEngine.executeTool("list_custom_workflows", {}, ctx);
    expect(listRes.success).toBe(true);
    expect(listRes.workflows).toHaveLength(1);

    const execRes = await semanticIntentEngine.executeTool(
      "run_dynamic_workflow",
      { workflowNameOrInstruction: "patna rates" },
      ctx
    );
    expect(runSpy).toHaveBeenCalledWith("Fetch Patna petrol and gold rates", expect.objectContaining({ channel: "telegram" }));
    expect(execRes.success).toBe(true);
    expect(execRes.workflowUsed).toBe("patna rates");
    expect(execRes.message).toContain("Petrol");
  });
});
