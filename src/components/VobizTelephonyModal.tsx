import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneForwarded,
  Settings,
  Radio,
  Clock,
  Copy,
  Check,
  X,
  Play,
  RefreshCw,
  Trash2,
  FileText,
  Sparkles,
  Phone,
} from 'lucide-react';
import { getApiUrl } from '@/utils/api';

interface VobizTelephonyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ForwardingCodes {
  targetNumber: string;
  whenUnanswered: string;
  whenUnreachable: string;
  whenBusy: string;
  allCalls: string;
  deactivateAll: string;
}

export const VobizTelephonyModal: React.FC<VobizTelephonyModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'dialer' | 'forwarding' | 'logs' | 'settings'>('dialer');

  const [config, setConfig] = useState({
    authId: '',
    authToken: '',
    hasAuthToken: false,
    apiBaseUrl: 'https://api.vobiz.ai',
    virtualNumber: '',
    bossName: 'Divakar',
    bossNotificationNumber: '',
    unavailabilityReason: 'auto',
    customGreeting: '',
    isLive: false,
  });
  const [forwardingCodes, setForwardingCodes] = useState<ForwardingCodes>({
    targetNumber: '<VOBIZ_NUMBER>',
    whenUnanswered: '**61*<VOBIZ_NUMBER>#',
    whenUnreachable: '**62*<VOBIZ_NUMBER>#',
    whenBusy: '**67*<VOBIZ_NUMBER>#',
    allCalls: '**21*<VOBIZ_NUMBER>#',
    deactivateAll: '##002#',
  });
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // Dialer State
  const [dialNumber, setDialNumber] = useState('');
  const [dialMsg, setDialMsg] = useState('');
  const [isDialing, setIsDialing] = useState(false);
  const [dialResult, setDialResult] = useState<{ success: boolean; message: string; callUuid?: string } | null>(null);

  // Call Logs State
  const [logs, setLogs] = useState<any[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<any | null>(null);

  // Copy states
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      loadConfig();
      loadLogs();
    }
  }, [isOpen]);

  const loadConfig = async () => {
    try {
      const res = await fetch('/api/vobiz/config');
      const data = await res.json();
      if (data.ok && data.config) {
        setConfig((prev) => ({ ...prev, ...data.config }));
      }
      if (data.forwardingCodes) {
        setForwardingCodes(data.forwardingCodes);
      }
    } catch {}
  };

  const loadLogs = async () => {
    setLogsLoading(true);
    try {
      const res = await fetch('/api/vobiz/call-logs?limit=50');
      const data = await res.json();
      if (data.ok && data.logs) {
        setLogs(data.logs);
      }
    } catch {}
    setLogsLoading(false);
  };

  const handleClearLogs = async () => {
    try {
      const res = await fetch('/api/vobiz/call-logs/clear', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setLogs([]);
        setSelectedLog(null);
      }
    } catch {}
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveStatus('Saving...');
    try {
      const res = await fetch('/api/vobiz/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (data.ok) {
        setConfig((prev) => ({ ...prev, ...data.config }));
        if (data.forwardingCodes) setForwardingCodes(data.forwardingCodes);
        setSaveStatus('Settings saved & Vobiz Telephony ready!');
        setTimeout(() => setSaveStatus(null), 3500);
      } else {
        setSaveStatus('Error saving: ' + (data.error || 'Failed'));
      }
    } catch (err: any) {
      setSaveStatus('Network error: ' + err.message);
    }
  };

  const handleMakeCall = async () => {
    const clean = dialNumber.replace(/\D/g, '');
    if (!clean || clean.length < 10) {
      setDialResult({ success: false, message: 'Kripya valid 10-digit phone number dalein.' });
      return;
    }
    setIsDialing(true);
    setDialResult(null);

    try {
      const res = await fetch('/api/vobiz/make-call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: clean, customMessage: dialMsg }),
      });
      const data = await res.json();
      setDialResult(data);
      if (data.success) {
        setTimeout(loadLogs, 3000);
      }
    } catch (err: any) {
      setDialResult({ success: false, message: err?.message || 'Call trigger failed' });
    } finally {
      setIsDialing(false);
    }
  };

  const resolveWebhookUrl = (pathSuffix: string) => {
    const resolved = getApiUrl(pathSuffix);
    if (resolved.startsWith('http')) return resolved;
    if (typeof window !== 'undefined') {
      return `${window.location.origin}${resolved}`;
    }
    return `http://localhost:3000${pathSuffix}`;
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2200);
  };

  if (!isOpen) return null;

  const answerUrl = resolveWebhookUrl('/api/vobiz/incoming-call');
  const hangupUrl = resolveWebhookUrl('/api/vobiz/call-status');
  const hasVirtualNum = Boolean(config.virtualNumber && config.virtualNumber.replace(/\D/g, '').length >= 10);

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-4xl bg-[#090d16] border border-cyan-500/30 rounded-3xl shadow-[0_0_50px_rgba(6,182,212,0.2)] overflow-hidden text-slate-200 flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-5 border-b border-cyan-500/20 bg-gradient-to-r from-cyan-950/40 via-slate-900 to-indigo-950/40">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.4)]">
                <PhoneCall className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-black tracking-wide text-white flex items-center gap-2">
                    FRIDAY <span className="text-cyan-400">Vobiz AI Call Assistant</span>
                  </h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                    Vobiz +91 Divert & Dialer
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Busy, Unanswered ya Out-of-Network calls par Friday khud baat karke WhatsApp par summary bhejegi
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1 sm:gap-2 px-5 pt-3 border-b border-slate-800/80 bg-slate-950/40 overflow-x-auto no-scrollbar">
            <button
              onClick={() => setActiveTab('dialer')}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold transition-all border-b-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'dialer'
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <PhoneOutgoing className="w-4 h-4" />
              Dialer & Webhooks
            </button>
            <button
              onClick={() => setActiveTab('forwarding')}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold transition-all border-b-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'forwarding'
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <PhoneForwarded className="w-4 h-4" />
              Call Divert Setup
            </button>
            <button
              onClick={() => setActiveTab('logs')}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold transition-all border-b-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'logs'
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Clock className="w-4 h-4" />
              Call Logs
              {logs.length > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full bg-cyan-500/20 text-cyan-400 text-[10px]">
                  {logs.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold transition-all border-b-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'settings'
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Settings className="w-4 h-4" />
              Vobiz API Settings
              {config.isLive && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              )}
            </button>
          </div>

          {/* Tab Contents */}
          <div className="p-5 overflow-y-auto flex-1 space-y-5">
            {/* ───────────────── TAB 1: DIALER & WEBHOOKS ───────────────── */}
            {activeTab === 'dialer' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Left: Outbound Call Trigger */}
                <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-cyan-300 flex items-center gap-2 mb-3">
                      <Sparkles className="w-4 h-4 text-cyan-400" />
                      Make Outbound Phone Call via Friday
                    </h3>
                    <p className="text-xs text-slate-400 mb-4">
                      Kisi bhi 10-digit Indian phone number par Vobiz se call lagayein. Friday aapka custom message Hindi/Hinglish mein bolkar baat karegi.
                    </p>

                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                          Target Phone Number (+91)
                        </label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-2.5 text-xs text-slate-500 font-bold">
                            +91
                          </span>
                          <input
                            type="tel"
                            value={dialNumber}
                            onChange={(e) => setDialNumber(e.target.value)}
                            placeholder="9876543210"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl py-2 pl-12 pr-4 text-sm text-white focus:outline-none focus:border-cyan-500 font-mono tracking-wider"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                          Custom Opening Message (Optional)
                        </label>
                        <textarea
                          rows={2}
                          value={dialMsg}
                          onChange={(e) => setDialMsg(e.target.value)}
                          placeholder="e.g. Namaste! Divakar ji ne bola hai ki kal subah 11 baje meeting confirm hai."
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-slate-800">
                    <button
                      onClick={handleMakeCall}
                      disabled={isDialing || !dialNumber}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-sm shadow-[0_0_20px_rgba(6,182,212,0.3)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {isDialing ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          Initiating Vobiz Call...
                        </>
                      ) : (
                        <>
                          <PhoneCall className="w-4 h-4" />
                          Call Now via Vobiz + Friday
                        </>
                      )}
                    </button>

                    {dialResult && (
                      <div
                        className={`mt-3 p-3 rounded-xl text-xs ${
                          dialResult.success
                            ? 'bg-emerald-950/40 border border-emerald-500/40 text-emerald-300'
                            : 'bg-rose-950/40 border border-rose-500/40 text-rose-300'
                        }`}
                      >
                        {dialResult.message}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Vobiz Console Webhooks & Status */}
                <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-4">
                  <h3 className="text-sm font-bold text-indigo-300 flex items-center gap-2">
                    <Radio className="w-4 h-4 text-indigo-400 animate-pulse" />
                    Vobiz Voice Application Status
                  </h3>

                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Vobiz Virtual Number:</span>
                      <span className="font-mono font-bold text-cyan-400">
                        {config.virtualNumber || 'Not Configured'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Gateway Status:</span>
                      <span
                        className={`font-bold flex items-center gap-1.5 ${
                          config.isLive ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            config.isLive ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                          }`}
                        />
                        {config.isLive ? 'Active & Ready' : 'Setup Credentials'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">WhatsApp Summary Alert:</span>
                      <span className="font-mono text-slate-300">
                        +{config.bossNotificationNumber || 'Set in Settings'}
                      </span>
                    </div>
                  </div>

                  {/* Answer URL */}
                  <div className="p-3 bg-cyan-950/20 border border-cyan-500/30 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-cyan-300">1. Vobiz Answer URL (POST):</span>
                      <button
                        onClick={() => copyText('answer', answerUrl)}
                        className="px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/40 text-cyan-300 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {copiedKey === 'answer' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'answer' ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-slate-300 bg-black/40 p-2 rounded border border-cyan-500/20 break-all select-all">
                      {answerUrl}
                    </p>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs font-bold text-indigo-300">2. Vobiz Hangup URL (POST):</span>
                      <button
                        onClick={() => copyText('hangup', hangupUrl)}
                        className="px-2 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/40 text-indigo-300 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {copiedKey === 'hangup' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'hangup' ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-slate-300 bg-black/40 p-2 rounded border border-indigo-500/20 break-all select-all">
                      {hangupUrl}
                    </p>

                    <p className="text-[11px] text-slate-400 pt-1">
                      Vobiz Console ➔ <b>Voice Applications</b> me ye dono URLs paste karein aur apna Vobiz number is application se link karein.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ───────────────── TAB 2: CALL DIVERT / FORWARDING SETUP ───────────────── */}
            {activeTab === 'forwarding' && (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-900 to-cyan-950/40 border border-emerald-500/30">
                  <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2 mb-1">
                    <PhoneForwarded className="w-4 h-4" />
                    Auto-Answer jab aap Call na uthayein, Busy hon, ya Network se bahar hon
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Apne personal mobile SIM (Jio / Airtel / Vi / BSNL) par neeche diye <b>3 Conditional Call Forwarding</b> codes dial karein. Isse normal time par aapka phone hi bajega, lekin jab aap <b>call nahi uthayenge</b>, <b>busy honge</b>, ya <b>network se bahar honge</b>, to call automatically aapke Vobiz number (<b>{forwardingCodes.targetNumber}</b>) par divert ho jayega aur Friday call utha kar baat karegi!
                  </p>
                </div>

                {!hasVirtualNum && (
                  <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/40 text-xs text-amber-200 flex items-center justify-between">
                    <span>Pehle <b>Vobiz API Settings</b> tab me apna Vobiz Virtual Number save karein taaki exact dial codes ban sakein.</span>
                    <button
                      onClick={() => setActiveTab('settings')}
                      className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold cursor-pointer"
                    >
                      Open Settings
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      key: 'unanswered',
                      title: '1. Jab Call Na Uthayein (No Answer)',
                      desc: '20-25 second ring hone ke baad call Friday ke paas chali jayegi',
                      code: forwardingCodes.whenUnanswered,
                      badge: 'Recommended',
                    },
                    {
                      key: 'unreachable',
                      title: '2. Jab Network Se Bahar / Switch Off Hon',
                      desc: 'Out of coverage ya phone off hone par Friday call pick karegi',
                      code: forwardingCodes.whenUnreachable,
                      badge: 'Recommended',
                    },
                    {
                      key: 'busy',
                      title: '3. Jab Busy Hon ya Call Cut Karein',
                      desc: 'Dusri call par busy hone ya decline karne par Friday baat karegi',
                      code: forwardingCodes.whenBusy,
                      badge: 'Recommended',
                    },
                    {
                      key: 'cancel',
                      title: 'Sabhi Call Forwarding Band Karein',
                      desc: 'Jab bhi divert hatana ho to ye code dial karein',
                      code: forwardingCodes.deactivateAll,
                      badge: 'Reset / Off',
                    },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <h4 className="text-xs font-bold text-white">{item.title}</h4>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                              item.key === 'cancel'
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                            }`}
                          >
                            {item.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">{item.desc}</p>
                      </div>

                      <div className="flex items-center gap-2">
                        <code className="flex-1 bg-black/50 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-cyan-300 select-all truncate">
                          {item.code}
                        </code>
                        <button
                          onClick={() => copyText(item.key, item.code)}
                          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
                          title="Copy Dial Code"
                        >
                          {copiedKey === item.key ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                        {hasVirtualNum || item.key === 'cancel' ? (
                          <a
                            href={`tel:${item.code.replace(/#/g, '%23')}`}
                            className="px-3 py-2 rounded-xl bg-emerald-600/80 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 transition-colors"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Dial
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-xl bg-slate-900/50 border border-slate-800 text-[11px] text-slate-400 space-y-1">
                  <p>
                    <b className="text-slate-200">Note (Jio / Airtel / Vi):</b> Agar USSD code carrier par kaam na kare, to Android/iPhone me <b>Phone App ➔ Settings ➔ Calling Accounts / Call Forwarding</b> me jaakar <i>When busy</i>, <i>When unanswered</i>, aur <i>When unreachable</i> me apna Vobiz number <b>{forwardingCodes.targetNumber}</b> daal sakte hain.
                  </p>
                </div>
              </div>
            )}

            {/* ───────────────── TAB 3: CALL LOGS ───────────────── */}
            {activeTab === 'logs' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="text-xs text-slate-400">
                    Recent incoming/diverted aur outbound calls jo Friday AI ne handle ki hain.
                  </div>
                  <div className="flex items-center gap-2">
                    {logs.length > 0 && (
                      <button
                        onClick={handleClearLogs}
                        className="px-3 py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear
                      </button>
                    )}
                    <button
                      onClick={loadLogs}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>
                </div>

                {logs.length === 0 ? (
                  <div className="p-10 text-center bg-slate-900/40 rounded-2xl border border-slate-800">
                    <PhoneIncoming className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                    <p className="text-sm text-slate-400 font-bold">Abhi tak koi Vobiz call record nahi hui hai.</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Apne Vobiz number par call karein ya Dialer tab se test call lagayein!
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
                      {logs.map((log, idx) => (
                        <div
                          key={log.callUuid || idx}
                          onClick={() => setSelectedLog(log)}
                          className={`p-3 rounded-xl border transition-all cursor-pointer ${
                            selectedLog?.callUuid === log.callUuid
                              ? 'bg-cyan-950/40 border-cyan-500/60 shadow-[0_0_15px_rgba(6,182,212,0.2)]'
                              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-mono font-bold text-sm text-white flex items-center gap-1.5">
                              {log.direction === 'inbound' ? (
                                <PhoneIncoming className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <PhoneOutgoing className="w-3.5 h-3.5 text-indigo-400" />
                              )}
                              {log.callerName ? `${log.callerName} (${log.from})` : log.from}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                              {log.durationSecs ? `${log.durationSecs}s` : 'Missed / Brief'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center justify-between">
                            <span>{new Date(log.startTime).toLocaleString('en-IN')}</span>
                            <span className="text-cyan-400 font-medium">
                              {log.turns?.length || 0} turns
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex flex-col max-h-[400px]">
                      {selectedLog ? (
                        <div className="space-y-3 flex-1 overflow-y-auto">
                          <div className="border-b border-slate-800 pb-2 flex items-center justify-between">
                            <h4 className="text-xs font-bold text-white flex items-center gap-2">
                              <FileText className="w-4 h-4 text-cyan-400" />
                              {selectedLog.callerName ? `${selectedLog.callerName} (${selectedLog.from})` : selectedLog.from}
                            </h4>
                            {selectedLog.recordingUrl && (
                              <a
                                href={selectedLog.recordingUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" />
                                Recording
                              </a>
                            )}
                          </div>

                          {selectedLog.summary && (
                            <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-xs text-emerald-200 whitespace-pre-line">
                              <div className="font-bold text-[10px] uppercase tracking-wider text-emerald-400 mb-1">
                                AI Call Summary:
                              </div>
                              {selectedLog.summary}
                            </div>
                          )}

                          <div className="space-y-2 text-xs">
                            {selectedLog.turns?.map((turn: any, tIdx: number) => (
                              <div
                                key={tIdx}
                                className={`p-2.5 rounded-xl ${
                                  turn.speaker === 'friday'
                                    ? 'bg-cyan-950/30 border border-cyan-500/20 text-cyan-200'
                                    : 'bg-slate-900 border border-slate-800 text-slate-200'
                                }`}
                              >
                                <div className="font-bold text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                                  {turn.speaker === 'friday' ? 'Friday' : selectedLog.callerName || 'Caller'}:
                                </div>
                                <p>{turn.text}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-xs">
                          <FileText className="w-8 h-8 mb-2 opacity-50" />
                          Left side se koi call select karke transcript aur summary dekhein
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ───────────────── TAB 4: SETTINGS ───────────────── */}
            {activeTab === 'settings' && (
              <form onSubmit={handleSaveConfig} className="space-y-4 max-w-xl mx-auto">
                <div className="p-3 bg-cyan-950/30 border border-cyan-500/30 rounded-xl text-xs text-cyan-300">
                  Apne <b>Vobiz Console (console.vobiz.ai)</b> se <b>Auth ID</b>, <b>Auth Token</b>, aur apna purchased <b>Virtual Number (+91...)</b> enter karein.
                </div>

                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">Vobiz Auth ID (X-Auth-ID)</label>
                      <input
                        type="text"
                        value={config.authId}
                        onChange={(e) => setConfig({ ...config, authId: e.target.value })}
                        placeholder="e.g. MA_XXXXXXXX"
                        required
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">Vobiz Auth Token</label>
                      <input
                        type="password"
                        value={config.authToken}
                        onChange={(e) => setConfig({ ...config, authToken: e.target.value })}
                        placeholder={config.hasAuthToken ? 'Saved (enter new to change)' : '••••••••••••'}
                        required={!config.hasAuthToken}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">
                        Vobiz Virtual Number (+91)
                      </label>
                      <input
                        type="text"
                        value={config.virtualNumber}
                        onChange={(e) => setConfig({ ...config, virtualNumber: e.target.value })}
                        placeholder="+918047123456"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">API Base URL</label>
                      <input
                        type="text"
                        value={config.apiBaseUrl}
                        onChange={(e) => setConfig({ ...config, apiBaseUrl: e.target.value })}
                        placeholder="https://api.vobiz.ai"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">Boss Display Name</label>
                      <input
                        type="text"
                        value={config.bossName}
                        onChange={(e) => setConfig({ ...config, bossName: e.target.value })}
                        placeholder="Divakar"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">Boss WhatsApp Alert Number</label>
                      <input
                        type="text"
                        value={config.bossNotificationNumber}
                        onChange={(e) => setConfig({ ...config, bossNotificationNumber: e.target.value })}
                        placeholder="919876543210"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      Default Call Divert Greeting Mode
                    </label>
                    <select
                      value={config.unavailabilityReason}
                      onChange={(e) => setConfig({ ...config, unavailabilityReason: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value="auto">Auto (Call nahi uth pa rahe / Network se bahar)</option>
                      <option value="busy">Busy Mode (Dusri call ya meeting me vyast)</option>
                      <option value="unreachable">Out of Network / Switch Off Mode</option>
                      <option value="no-answer">No-Answer Mode (Call receive nahi kar paaye)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      Custom Receptionist Greeting (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={config.customGreeting}
                      onChange={(e) => setConfig({ ...config, customGreeting: e.target.value })}
                      placeholder="Khali chhodein to Friday automatically caller ke naam aur mode ke hisaab se Hindi me greet karegi."
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                <div className="pt-3">
                  <button
                    type="submit"
                    className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-xs uppercase tracking-wider shadow-[0_0_20px_rgba(6,182,212,0.3)] transition-all cursor-pointer"
                  >
                    Save & Activate Vobiz Call Assistant
                  </button>

                  {saveStatus && (
                    <div className="mt-2 text-center text-xs font-bold text-slate-200">
                      {saveStatus}
                    </div>
                  )}
                </div>
              </form>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
