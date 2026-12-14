import crypto from "crypto";
import { google } from "googleapis";
import { db } from "./firebaseAdmin";

export type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export const GOOGLE_ECOSYSTEM_SCOPES: string[] = [
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/contacts",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/youtube.readonly",
];

export interface StoredGoogleTokenRecord {
  id: string;
  encryptedRefreshToken: string;
  iv: string;
  tag: string;
  email?: string;
  name?: string;
  picture?: string;
  scopes: string[];
  connectedAt: number;
  updatedAt: number;
}

export interface GoogleConnectionStatus {
  oauthConfigured: boolean;
  connected: boolean;
  source: "db" | "env" | "none";
  email?: string;
  name?: string;
  picture?: string;
  scopes: string[];
  redirectUri: string;
  missingEnvVars: string[];
  connectedAt?: number;
}

const TOKEN_COLLECTION = () => db.collection("google_oauth_tokens");
const TOKEN_DOC_ID = "primary_google_account";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

class GoogleAuthService {
  private cachedRecord: StoredGoogleTokenRecord | null = null;
  private cachedRefreshToken: string | null = null;
  private hydrated = false;
  private hydratePromise: Promise<void> | null = null;
  private lastHydrateAttemptAt = 0;

  private getEncryptionSecret(): Buffer {
    const raw =
      process.env.ENCRYPTION_KEY ||
      process.env.VAULT_MASTER_KEY ||
      process.env.APP_KEY ||
      process.env.GOOGLE_CLIENT_SECRET ||
      "friday_google_oauth_default_key_2026";
    return crypto.createHash("sha256").update(raw).digest();
  }

  private getStateSigningSecret(): string {
    return (
      process.env.ENCRYPTION_KEY ||
      process.env.APP_KEY ||
      process.env.GOOGLE_CLIENT_SECRET ||
      "friday_google_oauth_state_secret_2026"
    );
  }

  private encryptToken(token: string): { iv: string; encryptedData: string; tag: string } {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.getEncryptionSecret(), iv);
    let encrypted = cipher.update(token, "utf8", "hex");
    encrypted += cipher.final("hex");
    const tag = cipher.getAuthTag().toString("hex");
    return { iv: iv.toString("hex"), encryptedData: encrypted, tag };
  }

  private decryptToken(encryptedData: string, ivHex: string, tagHex: string): string {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      this.getEncryptionSecret(),
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    let decrypted = decipher.update(encryptedData, "hex", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  }

  public getClientCredentials(): {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    missingEnvVars: string[];
  } {
    const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
    const explicitRedirect = (process.env.GOOGLE_REDIRECT_URI || "").trim();
    const backendBase = (process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL || "").trim().replace(/\/+$/, "");
    const port = Number(process.env.PORT) || 3000;
    const redirectUri =
      explicitRedirect ||
      (backendBase ? `${backendBase}/api/google/auth/callback` : `http://localhost:${port}/api/google/auth/callback`);

    const missingEnvVars: string[] = [];
    if (!clientId) missingEnvVars.push("GOOGLE_CLIENT_ID");
    if (!clientSecret) missingEnvVars.push("GOOGLE_CLIENT_SECRET");

    return { clientId, clientSecret, redirectUri, missingEnvVars };
  }

  public async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    if (Date.now() - this.lastHydrateAttemptAt < 30_000) return;

    this.lastHydrateAttemptAt = Date.now();
    this.hydratePromise = (async () => {
      try {
        if (!db) {
          this.hydrated = true;
          return;
        }
        const doc = await TOKEN_COLLECTION().doc(TOKEN_DOC_ID).get();
        if (doc.exists) {
          const rec = doc.data() as StoredGoogleTokenRecord;
          if (rec?.encryptedRefreshToken && rec.iv && rec.tag) {
            this.cachedRecord = rec;
            this.cachedRefreshToken = this.decryptToken(rec.encryptedRefreshToken, rec.iv, rec.tag);
          }
        }
        this.hydrated = true;
      } catch (err: any) {
        console.warn("[GoogleAuth] Could not hydrate DB token (using env fallback if any):", err?.message || err);
      } finally {
        this.hydratePromise = null;
      }
    })();

    return this.hydratePromise;
  }

  public getEffectiveRefreshTokenSync(): { token: string | null; source: "db" | "env" | "none" } {
    if (this.cachedRefreshToken) {
      return { token: this.cachedRefreshToken, source: "db" };
    }
    const envToken = (process.env.GOOGLE_REFRESH_TOKEN || "").trim();
    if (envToken) {
      return { token: envToken, source: "env" };
    }
    return { token: null, source: "none" };
  }

  public async getOAuthClient(): Promise<OAuth2Client | null> {
    await this.ensureHydrated();
    const { clientId, clientSecret, redirectUri } = this.getClientCredentials();
    if (!clientId || !clientSecret) return null;

    const { token } = this.getEffectiveRefreshTokenSync();
    if (!token) return null;

    const client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    client.setCredentials({ refresh_token: token });
    return client;
  }

  /**
   * Synchronous fallback for callers that already ensured hydration or rely on env/cached token.
   */
  public getOAuthClientSync(): OAuth2Client | null {
    const { clientId, clientSecret, redirectUri } = this.getClientCredentials();
    if (!clientId || !clientSecret) return null;

    const { token } = this.getEffectiveRefreshTokenSync();
    if (!token) return null;

    const client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    client.setCredentials({ refresh_token: token });
    return client;
  }

  /**
   * Generates a short-lived HMAC-SHA256 signed OAuth state token to prevent CSRF on callback.
   */
  public createSignedState(returnTo?: string): string {
    const payload = {
      ts: Date.now(),
      nonce: crypto.randomBytes(12).toString("hex"),
      returnTo: returnTo && returnTo.startsWith("/") ? returnTo : "/",
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = crypto
      .createHmac("sha256", this.getStateSigningSecret())
      .update(encoded)
      .digest("base64url");
    return `${encoded}.${sig}`;
  }

  public verifySignedState(state: string): { valid: boolean; returnTo: string } {
    try {
      const parts = String(state || "").split(".");
      if (parts.length !== 2) return { valid: false, returnTo: "/" };
      const [encoded, sig] = parts;
      const expected = crypto
        .createHmac("sha256", this.getStateSigningSecret())
        .update(encoded)
        .digest("base64url");

      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return { valid: false, returnTo: "/" };
      }

      const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      if (!payload?.ts || Date.now() - Number(payload.ts) > OAUTH_STATE_TTL_MS) {
        return { valid: false, returnTo: "/" };
      }

      const returnTo = typeof payload.returnTo === "string" && payload.returnTo.startsWith("/") ? payload.returnTo : "/";
      return { valid: true, returnTo };
    } catch {
      return { valid: false, returnTo: "/" };
    }
  }

  public generateAuthUrl(overrideRedirectUri?: string, returnTo?: string): {
    ok: boolean;
    authUrl?: string;
    redirectUri: string;
    missingEnvVars: string[];
    message: string;
  } {
    const { clientId, clientSecret, redirectUri, missingEnvVars } = this.getClientCredentials();
    const effectiveRedirect = (overrideRedirectUri || redirectUri).trim();

    if (missingEnvVars.length > 0) {
      return {
        ok: false,
        redirectUri: effectiveRedirect,
        missingEnvVars,
        message: `Google OAuth configure nahi hai. .env me ${missingEnvVars.join(", ")} add karein.`,
      };
    }

    const client = new google.auth.OAuth2(clientId, clientSecret, effectiveRedirect);
    const state = this.createSignedState(returnTo);
    const authUrl = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: true,
      scope: GOOGLE_ECOSYSTEM_SCOPES,
      state,
    });

    return {
      ok: true,
      authUrl,
      redirectUri: effectiveRedirect,
      missingEnvVars: [],
      message: "Google OAuth consent URL ready hai.",
    };
  }

  public async handleOAuthCallback(
    code: string,
    state: string,
    overrideRedirectUri?: string
  ): Promise<{
    success: boolean;
    email?: string;
    name?: string;
    returnTo: string;
    message: string;
  }> {
    const stateCheck = this.verifySignedState(state);
    if (!stateCheck.valid) {
      return {
        success: false,
        returnTo: "/",
        message: "OAuth state invalid ya expired hai. Kripya dobara Connect Google par click karein.",
      };
    }

    const { clientId, clientSecret, redirectUri, missingEnvVars } = this.getClientCredentials();
    if (missingEnvVars.length > 0) {
      return {
        success: false,
        returnTo: stateCheck.returnTo,
        message: `Server par ${missingEnvVars.join(", ")} missing hai.`,
      };
    }

    const effectiveRedirect = (overrideRedirectUri || redirectUri).trim();
    const client = new google.auth.OAuth2(clientId, clientSecret, effectiveRedirect);

    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    const refreshToken = tokens.refresh_token || this.getEffectiveRefreshTokenSync().token;
    if (!refreshToken) {
      return {
        success: false,
        returnTo: stateCheck.returnTo,
        message: "Google ne refresh_token nahi diya. Google Account permissions me app revoke karke dobara Connect karein.",
      };
    }

    let email: string | undefined;
    let name: string | undefined;
    let picture: string | undefined;
    try {
      const oauth2 = google.oauth2({ version: "v2", auth: client });
      const userInfo = await oauth2.userinfo.get();
      email = userInfo.data.email || undefined;
      name = userInfo.data.name || undefined;
      picture = userInfo.data.picture || undefined;
    } catch (err: any) {
      console.warn("[GoogleAuth] Could not fetch userinfo after OAuth:", err?.message || err);
    }

    const grantedScopes = typeof tokens.scope === "string"
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : [...GOOGLE_ECOSYSTEM_SCOPES];

    await this.saveRefreshToken(refreshToken, { email, name, picture, scopes: grantedScopes });

    return {
      success: true,
      email,
      name,
      returnTo: stateCheck.returnTo,
      message: `Google account${email ? ` (${email})` : ""} successfully connect ho gaya!`,
    };
  }

  public async saveRefreshToken(
    refreshToken: string,
    meta?: { email?: string; name?: string; picture?: string; scopes?: string[] }
  ): Promise<void> {
    const cleanToken = refreshToken.trim();
    const { iv, encryptedData, tag } = this.encryptToken(cleanToken);
    const now = Date.now();
    const record: StoredGoogleTokenRecord = {
      id: TOKEN_DOC_ID,
      encryptedRefreshToken: encryptedData,
      iv,
      tag,
      email: meta?.email || this.cachedRecord?.email,
      name: meta?.name || this.cachedRecord?.name,
      picture: meta?.picture || this.cachedRecord?.picture,
      scopes: meta?.scopes?.length ? meta.scopes : this.cachedRecord?.scopes || [...GOOGLE_ECOSYSTEM_SCOPES],
      connectedAt: this.cachedRecord?.connectedAt || now,
      updatedAt: now,
    };

    this.cachedRecord = record;
    this.cachedRefreshToken = cleanToken;
    this.hydrated = true;

    try {
      if (db) {
        await TOKEN_COLLECTION().doc(TOKEN_DOC_ID).set(record);
      }
    } catch (err: any) {
      console.warn("[GoogleAuth] Failed to persist encrypted token to DB (kept in memory):", err?.message || err);
    }
  }

  public async disconnect(): Promise<void> {
    this.cachedRecord = null;
    this.cachedRefreshToken = null;
    this.hydrated = true;
    try {
      if (db) {
        await TOKEN_COLLECTION().doc(TOKEN_DOC_ID).delete();
      }
    } catch (err: any) {
      console.warn("[GoogleAuth] DB token delete warning:", err?.message || err);
    }
  }

  public async getStatus(): Promise<GoogleConnectionStatus> {
    await this.ensureHydrated();
    const { clientId, clientSecret, redirectUri, missingEnvVars } = this.getClientCredentials();
    const oauthConfigured = Boolean(clientId && clientSecret);
    const { token, source } = this.getEffectiveRefreshTokenSync();

    // If connected via env without cached profile metadata, fetch profile lazily once
    if (oauthConfigured && token && source === "env" && !this.cachedRecord?.email) {
      try {
        const client = await this.getOAuthClient();
        if (client) {
          const oauth2 = google.oauth2({ version: "v2", auth: client });
          const info = await oauth2.userinfo.get();
          this.cachedRecord = {
            id: TOKEN_DOC_ID,
            encryptedRefreshToken: "",
            iv: "",
            tag: "",
            email: info.data.email || undefined,
            name: info.data.name || undefined,
            picture: info.data.picture || undefined,
            scopes: [...GOOGLE_ECOSYSTEM_SCOPES],
            connectedAt: Date.now(),
            updatedAt: Date.now(),
          };
        }
      } catch {
        // Non-fatal; env token may have partial scopes
      }
    }

    return {
      oauthConfigured,
      connected: Boolean(oauthConfigured && token),
      source,
      email: this.cachedRecord?.email,
      name: this.cachedRecord?.name,
      picture: this.cachedRecord?.picture,
      scopes: this.cachedRecord?.scopes || (token ? [...GOOGLE_ECOSYSTEM_SCOPES] : []),
      redirectUri,
      missingEnvVars,
      connectedAt: this.cachedRecord?.connectedAt,
    };
  }
}

export const googleAuthService = new GoogleAuthService();
