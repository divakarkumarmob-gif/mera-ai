import { Router } from "express";
import { vobizService } from "../services/vobizService";
import { whatsappFeatureEngine } from "../services/whatsappFeatureEngine";
import { fast2SmsService } from "../services/fast2SmsService";

function resolveRequestBaseUrl(req: any): string {
  const host = req.get("host") || "localhost:3000";
  const protocol = req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  return `${protocol}://${host}`;
}

export function createTelephonyRouter(): Router {
  const router = Router();

  // ── 1-Click Live Voice Call Session Validation ─────────────────────────────
  router.get("/api/call/validate-session", async (req, res) => {
    try {
      const callId = String(req.query.callId || "").trim();
      const validation = await whatsappFeatureEngine.validateCallSession(callId);
      res.json({ ok: validation.valid, ...validation });
    } catch (e: any) {
      res.status(500).json({ ok: false, valid: false, message: e?.message || "Validation error" });
    }
  });

  // ── Call Declined Busy Message Endpoint ────────────────────────────────────
  router.post("/api/call/decline", async (req, res) => {
    try {
      const { callId, callerName } = req.body || {};
      const success = await whatsappFeatureEngine.handleCallDeclined(callId, callerName);
      res.json({ ok: success });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message });
    }
  });

  // ── Post-Call Summary WhatsApp Delivery Endpoint ───────────────────────────
  router.post("/api/call/end-summary", async (req, res) => {
    try {
      const { callId, callerName, durationSeconds, durationSecs, transcript } = req.body || {};
      if (!callId) {
        return res.status(400).json({ ok: false, error: "callId is required" });
      }
      const normalizedDuration = Number(durationSecs ?? durationSeconds) || 0;
      const normalizedTranscript = Array.isArray(transcript)
        ? transcript.join("\n")
        : typeof transcript === "string"
        ? transcript
        : "";
      const success = await whatsappFeatureEngine.handleCallEndedSummary(
        String(callId),
        String(callerName || "Boss DK"),
        normalizedDuration,
        normalizedTranscript
      );
      res.json({ ok: success });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message });
    }
  });

  // ── Fast2SMS Dispatch Endpoint ─────────────────────────────────────────────
  router.post("/api/fast2sms/send", async (req, res) => {
    try {
      const { numbers, message } = req.body || {};
      if (!numbers || !message) {
        return res.status(400).json({ ok: false, error: "numbers and message are required" });
      }
      const result = await fast2SmsService.sendSms(numbers, message);
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message });
    }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // VOBIZ INDIAN CLOUD TELEPHONY (+91 VIRTUAL NUMBER & CALL DIVERT ASSISTANT)
  // ══════════════════════════════════════════════════════════════════════════

  // 1. Inbound / Conditionally-Forwarded / Outbound Answer URL Webhook
  router.all(["/api/vobiz/incoming-call", "/api/vobiz/answer"], async (req, res) => {
    const traceId = `vobiz_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const clientIp = (req.headers["x-forwarded-for"] as string) || req.socket.remoteAddress || "Unknown";
    console.log(`[Vobiz:${traceId}] Answer URL hit: Method=${req.method} IP=${clientIp}`);

    try {
      const callUuid = String(
        req.body?.CallUUID || req.query?.CallUUID || req.body?.call_uuid || req.query?.call_uuid || `call_${Date.now()}`
      );
      const from = String(req.body?.From || req.query?.From || req.body?.from || req.query?.from || "Unknown");
      const to = String(req.body?.To || req.query?.To || req.body?.to || req.query?.to || "Friday");
      const direction = String(req.query?.direction || req.body?.Direction || req.query?.Direction || "");
      const forwardedFrom = String(
        req.body?.ForwardedFrom || req.query?.ForwardedFrom || req.body?.Diversion || req.query?.Diversion || ""
      );
      const sessionRef = String(req.query?.sessionRef || "");
      const baseUrl = resolveRequestBaseUrl(req);

      const { xml } = await vobizService.handleIncomingCall({
        callUuid,
        from,
        to,
        direction,
        forwardedFrom: forwardedFrom || undefined,
        sessionRef: sessionRef || undefined,
        baseUrl,
      });

      res.set("Content-Type", "application/xml; charset=utf-8");
      res.status(200).send(xml);
    } catch (e: any) {
      console.error(`[Vobiz:${traceId}] Answer webhook error:`, e);
      res.set("Content-Type", "application/xml; charset=utf-8");
      res.status(200).send(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Speak voice="WOMAN" language="hi-IN">नमस्ते! मैं Friday हूँ, अभी आपकी बात नोट कर रही हूँ।</Speak><Hangup/></Response>`
      );
    }
  });

  // 2. Process Caller's Speech (<Gather> Speech/Digits OR <Record> Fallback)
  router.all("/api/vobiz/process-speech", async (req, res) => {
    const traceId = `vobiz_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    try {
      const callUuid = String(
        req.query?.callUuid || req.body?.CallUUID || req.query?.CallUUID || req.body?.call_uuid || ""
      );
      const speech = String(
        req.body?.Speech || req.query?.Speech || req.body?.SpeechResult || req.query?.SpeechResult || ""
      );
      const digits = String(req.body?.Digits || req.query?.Digits || "");
      const recordingUrl = String(
        req.body?.RecordFile ||
          req.body?.RecordUrl ||
          req.body?.RecordingUrl ||
          req.query?.RecordFile ||
          req.query?.RecordUrl ||
          req.query?.RecordingUrl ||
          ""
      );
      const baseUrl = resolveRequestBaseUrl(req);

      const { xml } = await vobizService.handleSpeechInput({
        callUuid,
        speech,
        digits,
        recordingUrl,
        baseUrl,
      });

      res.set("Content-Type", "application/xml; charset=utf-8");
      res.status(200).send(xml);
    } catch (e: any) {
      console.error(`[Vobiz:${traceId}] Process speech error:`, e);
      res.set("Content-Type", "application/xml; charset=utf-8");
      res.status(200).send(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Speak voice="WOMAN" language="hi-IN">धन्यवाद, मैंने आपका संदेश नोट कर लिया है।</Speak><Hangup/></Response>`
      );
    }
  });

  // 3. Hangup / Status Callback (Call Ended, Duration, HangupCause, Recording)
  router.all("/api/vobiz/call-status", async (req, res) => {
    const traceId = `vobiz_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    try {
      const callUuid = String(req.body?.CallUUID || req.query?.CallUUID || req.body?.call_uuid || "");
      const status = String(req.body?.CallStatus || req.query?.CallStatus || req.body?.Status || "completed");
      const duration = req.body?.Duration || req.query?.Duration || req.body?.BillDuration || 0;
      const recordingUrl = String(req.body?.RecordFile || req.body?.RecordUrl || req.body?.RecordingUrl || "");
      const hangupCause = String(req.body?.HangupCause || req.query?.HangupCause || "");
      const from = String(req.body?.From || req.query?.From || "");
      const to = String(req.body?.To || req.query?.To || "");

      const session = await vobizService.handleCallStatus({
        callUuid,
        status,
        duration: Number(duration),
        recordingUrl: recordingUrl || undefined,
        hangupCause: hangupCause || undefined,
        from: from || undefined,
        to: to || undefined,
      });

      res.json({ ok: true, session });
    } catch (e: any) {
      console.error(`[Vobiz:${traceId}] Call status callback error:`, e);
      res.status(500).json({ ok: false, error: e?.message });
    }
  });

  // 4. Serve Dynamic Friday Voice Audio to Vobiz <Play>
  router.all("/api/vobiz/audio/:audioId", (req, res) => {
    const audioId = req.params.audioId;
    const audio = vobizService.getAudio(audioId);
    if (!audio) {
      return res.status(404).send("Audio expired or not found");
    }

    const totalLength = audio.buffer.length;
    const rangeHeader = req.headers.range;

    res.set({
      "Content-Type": audio.mimeType || "audio/mpeg",
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=1800",
      "Content-Disposition": "inline",
      Connection: "keep-alive",
    });

    if (req.method === "HEAD") {
      res.set("Content-Length", totalLength.toString());
      return res.status(200).end();
    }

    if (rangeHeader) {
      const parts = rangeHeader.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10) || 0;
      const end = parts[1] ? parseInt(parts[1], 10) : totalLength - 1;
      const chunksize = end - start + 1;
      const slicedBuffer = audio.buffer.subarray(start, end + 1);

      res.status(206);
      res.set({
        "Content-Range": `bytes ${start}-${end}/${totalLength}`,
        "Content-Length": chunksize.toString(),
      });
      return res.end(slicedBuffer);
    }

    res.set("Content-Length", totalLength.toString());
    return res.status(200).end(audio.buffer);
  });

  // 5. Vobiz Config & Conditional Call Forwarding MMI Codes (Protected by App Key)
  router.get("/api/vobiz/config", (_req, res) => {
    const config = vobizService.getPublicConfig();
    res.json({
      ok: true,
      config,
      forwardingCodes: vobizService.getCallForwardingCodes(config.virtualNumber),
    });
  });

  router.post("/api/vobiz/config", (req, res) => {
    try {
      const result = vobizService.saveConfig(req.body || {});
      res.json({
        ok: true,
        ...result,
        forwardingCodes: vobizService.getCallForwardingCodes(result.config.virtualNumber),
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message });
    }
  });

  // 6. Outbound Phone Call Trigger via Vobiz REST API (Protected by App Key)
  router.post("/api/vobiz/make-call", async (req, res) => {
    try {
      const { to, customMessage } = req.body || {};
      if (!to) {
        return res.status(400).json({ ok: false, error: "Phone number 'to' is required" });
      }
      const baseUrl = resolveRequestBaseUrl(req);
      const result = await vobizService.makeOutboundCall({
        to: String(to),
        customMessage: customMessage ? String(customMessage) : undefined,
        baseUrl,
      });
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message || "Outbound call failed" });
    }
  });

  // 7. Call Logs Management (Protected by App Key)
  router.get("/api/vobiz/call-logs", (req, res) => {
    const limit = Number(req.query.limit) || 50;
    res.json({ ok: true, logs: vobizService.getCallLogs(limit) });
  });

  router.post("/api/vobiz/call-logs/clear", (_req, res) => {
    res.json({ ok: vobizService.clearCallLogs() });
  });

  return router;
}
