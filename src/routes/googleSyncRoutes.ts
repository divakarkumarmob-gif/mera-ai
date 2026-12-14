import { Router } from "express";
import { googleAuthService } from "../services/googleAuthService";
import { googleSyncService, type GoogleSyncDomain } from "../services/googleSyncService";

const ALLOWED_DOMAINS = new Set<GoogleSyncDomain>([
  "calendar",
  "contacts",
  "tasks",
  "youtube",
  "gmail_expenses",
  "maps_places",
]);

function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveCallbackUrl(req: any): string | undefined {
  if (process.env.GOOGLE_REDIRECT_URI?.trim()) {
    return process.env.GOOGLE_REDIRECT_URI.trim();
  }
  const host = req.get?.("host");
  if (!host) return undefined;
  const proto = (req.headers?.["x-forwarded-proto"] as string)?.split(",")[0]?.trim() || req.protocol || "http";
  return `${proto}://${host}/api/google/auth/callback`;
}

export function createGoogleSyncRouter(): Router {
  const router = Router();

  router.get("/api/google/status", async (_req, res) => {
    try {
      const status = await googleSyncService.getFullStatus();
      res.json({ ok: true, ...status });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: "google_status_failed", message: e?.message || "Failed to read Google status" });
    }
  });

  router.get("/api/google/auth/url", async (req, res) => {
    try {
      const returnTo = typeof req.query.returnTo === "string" ? req.query.returnTo : "/";
      const redirectUri = resolveCallbackUrl(req);
      const result = googleAuthService.generateAuthUrl(redirectUri, returnTo);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: "oauth_url_failed", message: e?.message || "Failed to create OAuth URL" });
    }
  });

  router.get("/api/google/auth/callback", async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthError = typeof req.query.error === "string" ? req.query.error : "";

    res.setHeader("Content-Type", "text/html; charset=utf-8");

    if (oauthError) {
      return res.status(400).send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090d16;color:#f8fafc;padding:32px;"><h2>Google Connection Cancelled</h2><p>${escapeHtml(oauthError)}</p><script>setTimeout(()=>window.close(),2500);</script></body></html>`
      );
    }

    if (!code || !state) {
      return res.status(400).send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090d16;color:#f8fafc;padding:32px;"><h2>Invalid OAuth Callback</h2><p>Missing code or state parameter.</p></body></html>`
      );
    }

    try {
      const redirectUri = resolveCallbackUrl(req);
      const result = await googleAuthService.handleOAuthCallback(code, state, redirectUri);
      if (!result.success) {
        return res.status(400).send(
          `<!doctype html><html><body style="font-family:sans-serif;background:#090d16;color:#fca5a5;padding:32px;"><h2>Google Connect Failed</h2><p>${escapeHtml(result.message)}</p></body></html>`
        );
      }

      // Kick off initial sync non-blockingly
      googleSyncService.syncAll().catch(() => {});

      const safeMessage = escapeHtml(result.message);
      return res.status(200).send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090d16;color:#e2e8f0;padding:32px;text-align:center;">
          <h2 style="color:#34d399;">Google Ecosystem Connected!</h2>
          <p>${safeMessage}</p>
          <p style="color:#94a3b8;font-size:14px;">Initial sync (Calendar, Contacts, Tasks, Gmail, YouTube) background me start ho gaya hai. Aap ye tab band kar sakte hain.</p>
          <script>
            try { if (window.opener) { window.opener.postMessage({ type: "google_oauth_connected" }, "*"); } } catch(e) {}
            setTimeout(function(){ window.close(); }, 1800);
          </script>
        </body></html>`
      );
    } catch (e: any) {
      return res.status(500).send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090d16;color:#fca5a5;padding:32px;"><h2>OAuth Error</h2><p>${escapeHtml(e?.message || "Unexpected OAuth error")}</p></body></html>`
      );
    }
  });

  router.post("/api/google/disconnect", async (_req, res) => {
    try {
      await googleAuthService.disconnect();
      res.json({ ok: true, message: "Google account disconnected successfully." });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Failed to disconnect" });
    }
  });

  router.post("/api/google/sync", async (req, res) => {
    try {
      const rawDomains = Array.isArray(req.body?.domains) ? req.body.domains : undefined;
      const domains = rawDomains
        ?.map((d: any) => String(d).trim() as GoogleSyncDomain)
        .filter((d: GoogleSyncDomain) => ALLOWED_DOMAINS.has(d));

      const report = await googleSyncService.syncAll(domains?.length ? domains : undefined);
      res.json({ ok: report.success, ...report });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Google sync failed" });
    }
  });

  router.get("/api/google/youtube/library", async (req, res) => {
    try {
      const force = req.query.refresh === "true";
      const library = await googleSyncService.getYouTubeLibrary(force);
      if (!library) {
        return res.status(400).json({ ok: false, message: "Google account connected nahi hai ya YouTube scope missing hai." });
      }
      res.json({ ok: true, library });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Failed to fetch YouTube library" });
    }
  });

  router.get("/api/google/places", async (_req, res) => {
    try {
      const places = await googleSyncService.getSavedMapPlaces();
      res.json({ ok: true, places });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Failed to load saved places" });
    }
  });

  router.post("/api/google/places", async (req, res) => {
    try {
      const { label, address, category } = req.body || {};
      if (!label || !address) {
        return res.status(400).json({ ok: false, message: "label aur address dono zaroori hain." });
      }
      const result = await googleSyncService.saveMapPlace(String(label), String(address), category ? String(category) : undefined);
      res.json({ ok: true, ...result });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Failed to save map place" });
    }
  });

  router.delete("/api/google/places/:idOrLabel", async (req, res) => {
    try {
      const deleted = await googleSyncService.deleteMapPlace(req.params.idOrLabel);
      res.json({ ok: deleted, deleted });
    } catch (e: any) {
      res.status(500).json({ ok: false, message: e?.message || "Failed to delete place" });
    }
  });

  return router;
}
