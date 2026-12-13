import React, { useState, useEffect } from 'react';
import {
    Instagram,
    ShieldCheck,
    Sparkles,
    Key,
    Copy,
    EyeOff,
    Eye,
    Loader2,
    RefreshCw,
    AlertCircle,
    Check,
    Webhook,
    Unplug,
} from 'lucide-react';
import { getApiUrl } from '../../utils/api';

interface InstagramOfficialStatus {
    isLoggedIn: boolean;
    isConnected?: boolean;
    mode?: string;
    username: string | null;
    fullName: string | null;
    profilePicUrl?: string | null;
    accountId?: string | null;
    totalMessagesProcessed: number;
    totalWebhooksReceived?: number;
    autoReplyEnabled: boolean;
    lastError?: string | null;
    isConfigured?: boolean;
    hasAccessToken?: boolean;
    hasAppSecret?: boolean;
    hasVerifyToken?: boolean;
    webhookPath?: string;
}

export function InstagramBotCard() {
    const [status, setStatus] = useState<InstagramOfficialStatus | null>(null);
    const [accessToken, setAccessToken] = useState('');
    const [accountId, setAccountId] = useState('');
    const [appSecret, setAppSecret] = useState('');
    const [verifyToken, setVerifyToken] = useState('');
    const [showSecrets, setShowSecrets] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [showConfigForm, setShowConfigForm] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [copiedWebhook, setCopiedWebhook] = useState(false);
    const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

    const getWebhookUrl = () => {
        const resolved = getApiUrl('/api/instagram/webhook');
        if (resolved.startsWith('http')) return resolved;
        if (typeof window !== 'undefined') {
            return `${window.location.origin}${resolved}`;
        }
        return 'https://your-backend-domain.com/api/instagram/webhook';
    };

    const copyWebhookUrl = () => {
        navigator.clipboard.writeText(getWebhookUrl());
        setCopiedWebhook(true);
        setTimeout(() => setCopiedWebhook(false), 2000);
    };

    const fetchStatus = async () => {
        try {
            const r = await fetch('/api/instagram/status');
            const d = await r.json();
            setStatus(d);
        } catch {}
    };

    useEffect(() => {
        fetchStatus();
        const interval = setInterval(fetchStatus, 10000);
        return () => clearInterval(interval);
    }, []);

    const handleSaveConfig = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!accessToken.trim() && !verifyToken.trim() && !appSecret.trim()) {
            setFeedback({ type: 'error', message: 'Kripya kam se kam Access Token ya Webhook Secret/Verify Token enter karein.' });
            return;
        }

        setIsLoading(true);
        setFeedback({ type: 'info', message: 'Meta Graph API credentials verify & save ho rahe hain...' });

        try {
            const payload: Record<string, string> = {};
            if (accessToken.trim()) payload.accessToken = accessToken.trim();
            if (accountId.trim()) payload.accountId = accountId.trim();
            if (appSecret.trim()) payload.appSecret = appSecret.trim();
            if (verifyToken.trim()) payload.verifyToken = verifyToken.trim();

            const res = await fetch('/api/instagram/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json();

            if (data.ok || data.success) {
                setFeedback({
                    type: 'success',
                    message: data.message || 'Official Instagram Webhook connected!',
                });
                setAccessToken('');
                setAppSecret('');
                setVerifyToken('');
                setShowConfigForm(false);
                await fetchStatus();
            } else {
                setFeedback({
                    type: 'error',
                    message: data.message || data.error || 'Meta API verification failed.',
                });
            }
        } catch (err: any) {
            setFeedback({ type: 'error', message: err?.message || 'Server error while saving Instagram config.' });
        } finally {
            setIsLoading(false);
        }
    };

    const handleToggleAutoReply = async () => {
        if (!status) return;
        setIsLoading(true);
        const nextState = !status.autoReplyEnabled;

        try {
            const res = await fetch('/api/instagram/toggle-autoreply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: nextState }),
            });
            const data = await res.json();
            if (data.ok || data.success) {
                setStatus((prev) => (prev ? { ...prev, autoReplyEnabled: nextState } : null));
                setFeedback({
                    type: 'success',
                    message: nextState ? 'Instagram DM Natural Auto-Reply chalu ho gaya!' : 'Instagram DM Auto-Reply pause kiya gaya.',
                });
            }
        } catch {
            setFeedback({ type: 'error', message: 'Auto-reply switch karne me error aaya.' });
        } finally {
            setIsLoading(false);
        }
    };

    const handleDisconnect = async () => {
        if (!window.confirm('Kya aap Official Instagram Webhook configuration disconnect karna chahte hain?')) {
            return;
        }
        setIsLoading(true);
        try {
            await fetch('/api/instagram/disconnect', { method: 'POST' });
            setStatus(null);
            setFeedback({ type: 'info', message: 'Instagram Official API configuration disconnected.' });
            await fetchStatus();
        } catch {
            setFeedback({ type: 'error', message: 'Disconnect failed.' });
        } finally {
            setIsLoading(false);
        }
    };

    const isConnected = Boolean(status?.isConnected || status?.isLoggedIn);

    return (
        <div className="pt-3 border-t border-white/10 space-y-3">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 flex items-center justify-center p-0.5 shadow-md shadow-pink-500/20">
                        <Instagram className="w-3.5 h-3.5 text-white" />
                    </div>
                    <div>
                        <div className="flex items-center gap-1.5">
                            <span className="text-white font-bold text-sm">Instagram Official DM Bot</span>
                            <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-gradient-to-r from-pink-500/20 to-purple-500/20 text-pink-300 border border-pink-500/30">
                                Meta Webhook
                            </span>
                        </div>
                        <p className="text-[11px] text-slate-400">Official Graph API + WhatsApp-Style Natural Replies</p>
                    </div>
                </div>

                {isConnected ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_8px_rgba(16,185,129,0.2)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        Connected
                    </span>
                ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-white/5">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                        Not Connected
                    </span>
                )}
            </div>

            {/* Webhook Callback URL Banner */}
            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-slate-300 flex items-center gap-1">
                        <Webhook className="w-3 h-3 text-pink-400" />
                        Meta Webhook Callback URL
                    </span>
                    <button
                        type="button"
                        onClick={copyWebhookUrl}
                        className="text-[10px] text-pink-300 hover:text-pink-200 flex items-center gap-1 cursor-pointer"
                    >
                        {copiedWebhook ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedWebhook ? 'Copied' : 'Copy'}</span>
                    </button>
                </div>
                <div className="text-[10px] font-mono text-slate-400 break-all select-all bg-black/40 px-2 py-1 rounded-lg border border-white/5">
                    {getWebhookUrl()}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5 text-[9px]">
                    <span className={`px-1.5 py-0.5 rounded border ${status?.hasAccessToken ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                        Token: {status?.hasAccessToken ? 'Set' : 'Missing'}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${status?.hasAppSecret ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                        App Secret: {status?.hasAppSecret ? 'Set' : 'Missing'}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${status?.hasVerifyToken ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                        Verify Token: {status?.hasVerifyToken ? 'Set' : 'Missing'}
                    </span>
                </div>
            </div>

            {/* Feedback Banner */}
            {feedback && (
                <div
                    className={`p-2.5 rounded-xl text-xs flex items-start gap-2 border transition-all ${
                        feedback.type === 'success'
                            ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                            : feedback.type === 'error'
                            ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                            : 'bg-blue-950/60 border-blue-500/40 text-blue-200'
                    }`}
                >
                    {feedback.type === 'success' && <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />}
                    {feedback.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />}
                    {feedback.type === 'info' && <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-blue-400" />}
                    <div className="flex-1 leading-snug">{feedback.message}</div>
                    <button
                        type="button"
                        onClick={() => setFeedback(null)}
                        className="text-slate-400 hover:text-white text-xs ml-1"
                    >
                        ✕
                    </button>
                </div>
            )}

            {/* Connected View */}
            {isConnected && (
                <div className="p-3 rounded-2xl bg-gradient-to-b from-slate-900/90 to-purple-950/30 border border-purple-500/20 space-y-3">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                            {status?.profilePicUrl ? (
                                <img
                                    src={status.profilePicUrl}
                                    alt="Instagram Avatar"
                                    className="w-10 h-10 rounded-full border-2 border-pink-500/40 object-cover"
                                />
                            ) : (
                                <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-pink-500 to-purple-600 flex items-center justify-center font-bold text-white text-sm">
                                    {(status?.username || 'IG')[0].toUpperCase()}
                                </div>
                            )}
                            <div>
                                <div className="font-bold text-white text-xs flex items-center gap-1.5">
                                    <span>@{status?.username || 'instagram_business'}</span>
                                    <ShieldCheck className="w-3.5 h-3.5 text-pink-400" />
                                </div>
                                <div className="text-[11px] text-slate-400">
                                    {status?.fullName || 'Official Meta Account'}
                                    {status?.accountId ? ` • ID: ${status.accountId}` : ''}
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => setShowConfigForm(!showConfigForm)}
                                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-[11px] border border-white/10 transition-colors cursor-pointer"
                            >
                                {showConfigForm ? 'Close' : 'Update'}
                            </button>
                            <button
                                type="button"
                                onClick={handleDisconnect}
                                disabled={isLoading}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-[11px] border border-rose-500/20 transition-colors flex items-center gap-1 cursor-pointer"
                            >
                                <Unplug className="w-3 h-3" />
                                <span>Disconnect</span>
                            </button>
                        </div>
                    </div>

                    {/* Stats & Auto Reply Switch */}
                    <div className="grid grid-cols-3 gap-2 pt-1 border-t border-white/5 text-xs">
                        <div className="p-2 rounded-xl bg-slate-950/60 border border-white/5">
                            <span className="text-[10px] text-slate-400 block">DMs Handled</span>
                            <span className="text-base font-bold text-white">{status?.totalMessagesProcessed || 0}</span>
                        </div>
                        <div className="p-2 rounded-xl bg-slate-950/60 border border-white/5">
                            <span className="text-[10px] text-slate-400 block">Webhooks</span>
                            <span className="text-base font-bold text-white">{status?.totalWebhooksReceived || 0}</span>
                        </div>
                        <div className="p-2 rounded-xl bg-slate-950/60 border border-white/5 flex flex-col justify-between">
                            <span className="text-[10px] text-slate-400 block">AI Auto-Reply</span>
                            <div className="flex items-center justify-between">
                                <span className={`text-[11px] font-bold ${status?.autoReplyEnabled ? 'text-emerald-400' : 'text-slate-500'}`}>
                                    {status?.autoReplyEnabled ? 'Active' : 'Paused'}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleToggleAutoReply}
                                    disabled={isLoading}
                                    className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                        status?.autoReplyEnabled ? 'bg-pink-600' : 'bg-slate-700'
                                    }`}
                                >
                                    <span
                                        className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                                            status?.autoReplyEnabled ? 'translate-x-3' : 'translate-x-0'
                                        }`}
                                    />
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Credentials Form (when not connected or editing) */}
            {(!isConnected || showConfigForm) && (
                <div className="p-3 rounded-2xl bg-gradient-to-b from-slate-900/90 to-purple-950/20 border border-pink-500/20 space-y-3">
                    <div className="space-y-1">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-pink-400 font-semibold text-xs">
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Official Meta Instagram Messaging Setup</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowSecrets(!showSecrets)}
                                className="text-[10px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                            >
                                {showSecrets ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                <span>{showSecrets ? 'Hide' : 'Show'}</span>
                            </button>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-relaxed">
                            Meta Developer App ke <b>Instagram Messaging API</b> credentials yahan save karein (ya <code className="text-pink-300 font-mono">.env</code> me set karein).
                        </p>
                    </div>

                    <form onSubmit={handleSaveConfig} className="space-y-2">
                        <div>
                            <label className="text-[10px] font-semibold text-slate-300 flex items-center gap-1 mb-1">
                                <Key className="w-3 h-3 text-pink-400" />
                                <span>Instagram / Page Access Token</span>
                            </label>
                            <input
                                type={showSecrets ? 'text' : 'password'}
                                value={accessToken}
                                onChange={(e) => setAccessToken(e.target.value)}
                                placeholder="IGAA... ya EAA..."
                                disabled={isLoading}
                                className="w-full bg-slate-950/90 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-pink-500 font-mono"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-[10px] font-semibold text-slate-300 block mb-1">
                                    IG Account ID (Optional)
                                </label>
                                <input
                                    type="text"
                                    value={accountId}
                                    onChange={(e) => setAccountId(e.target.value)}
                                    placeholder="178414..."
                                    disabled={isLoading}
                                    className="w-full bg-slate-950/90 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-pink-500 font-mono"
                                />
                            </div>
                            <div>
                                <label className="text-[10px] font-semibold text-slate-300 block mb-1">
                                    Webhook Verify Token
                                </label>
                                <input
                                    type={showSecrets ? 'text' : 'password'}
                                    value={verifyToken}
                                    onChange={(e) => setVerifyToken(e.target.value)}
                                    placeholder="my_verify_secret"
                                    disabled={isLoading}
                                    className="w-full bg-slate-950/90 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-pink-500 font-mono"
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-[10px] font-semibold text-slate-300 block mb-1">
                                Meta App Secret (X-Hub-Signature-256 verification)
                            </label>
                            <input
                                type={showSecrets ? 'text' : 'password'}
                                value={appSecret}
                                onChange={(e) => setAppSecret(e.target.value)}
                                placeholder="Meta App Dashboard -> Settings -> Basic -> App Secret"
                                disabled={isLoading}
                                className="w-full bg-slate-950/90 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-pink-500 font-mono"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={isLoading}
                            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-600 via-rose-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white font-bold text-xs shadow-lg shadow-pink-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                        >
                            {isLoading ? (
                                <>
                                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                                    <span>Verifying & Saving...</span>
                                </>
                            ) : (
                                <>
                                    <Instagram className="w-4 h-4 text-white" />
                                    <span>Save & Verify Official API</span>
                                </>
                            )}
                        </button>
                    </form>

                    {/* Setup Help Accordion */}
                    <div className="pt-2 border-t border-white/5 flex flex-col gap-1.5">
                        <button
                            type="button"
                            onClick={() => setShowHelp(!showHelp)}
                            className="text-[11px] text-pink-400 hover:text-pink-300 font-semibold text-left flex items-center justify-between cursor-pointer"
                        >
                            <span>ℹ️ Meta Official Webhook kaise set karein?</span>
                            <span className="text-[10px]">{showHelp ? '▲ Hide' : '▼ View Steps'}</span>
                        </button>

                        {showHelp && (
                            <div className="p-3 rounded-xl bg-slate-950/90 border border-purple-500/20 text-[11px] text-slate-300 space-y-1.5 leading-relaxed">
                                <p>1. Apna Instagram account <b>Professional (Creator ya Business)</b> me switch karein.</p>
                                <p>2. <b>developers.facebook.com</b> par App banayein aur <b>Instagram API with Instagram Login</b> add karein.</p>
                                <p>3. <b>Webhooks</b> section me upar diya gaya Callback URL aur apna Verify Token daalkar verify karein.</p>
                                <p>4. <b>messages</b> webhook field ko <b>Subscribe</b> karein aur App Secret + Access Token yahan save karein.</p>
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={fetchStatus}
                        disabled={isLoading}
                        className="w-full py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 font-medium text-[11px] border border-white/5 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                        <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
                        <span>Refresh Status</span>
                    </button>
                </div>
            )}
        </div>
    );
}

export default InstagramBotCard;
