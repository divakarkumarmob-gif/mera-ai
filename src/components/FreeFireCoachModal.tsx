import React, { useState, useEffect } from "react";
import {
  Gamepad2,
  X,
  Smartphone,
  Wifi,
  Eye,
  Crosshair,
  Shield,
  Zap,
  Activity,
  Sliders,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  RefreshCw,
  Play,
  Upload,
  Bot,
  UserCheck,
  Heart,
  Flame,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";

interface FreeFireCoachModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const FreeFireCoachModal: React.FC<FreeFireCoachModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<"connect" | "custom_room" | "actions" | "analysis" | "copilot">("connect");
  const [phoneIp, setPhoneIp] = useState("192.168.1.");
  const [phonePort, setPhonePort] = useState("5555");
  const [connecting, setConnecting] = useState(false);
  const [devices, setDevices] = useState<any[]>([]);
  const [helperStatus, setHelperStatus] = useState<{ connected: boolean; count: number; devices: any[] }>({
    connected: false,
    count: 0,
    devices: [],
  });
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Custom Room State
  const [roomId, setRoomId] = useState("");
  const [roomPassword, setRoomPassword] = useState("");
  const [roomRole, setRoomRole] = useState<"spectate" | "player">("spectate");
  const [joiningRoom, setJoiningRoom] = useState(false);

  // Analysis State
  const [playerTag, setPlayerTag] = useState("DK Boss");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisReport, setAnalysisReport] = useState<any>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  // Co-Pilot State
  const [coPilotConfig, setCoPilotConfig] = useState<{
    coPlayEnabled: boolean;
    autoHealOnDamage: boolean;
    autoShootOnTarget: boolean;
    autoGlooOnDamage: boolean;
    afkTakeover: boolean;
    currentPilot: "boss" | "friday";
    preferredGunType: "shotgun" | "smg" | "ar" | "sniper";
  }>({
    coPlayEnabled: true,
    autoHealOnDamage: true,
    autoShootOnTarget: false,
    autoGlooOnDamage: true,
    afkTakeover: true,
    currentPilot: "boss",
    preferredGunType: "smg",
  });

  useEffect(() => {
    if (isOpen) {
      fetchDevices();
      fetchCoPilotConfig();
      fetchHelperStatus();
      const interval = setInterval(() => {
        fetchHelperStatus();
      }, 4000);
      return () => clearInterval(interval);
    }
  }, [isOpen]);

  const fetchHelperStatus = async () => {
    try {
      const res = await fetch("/api/gaming/freefire/helper/status");
      const data = await res.json();
      if (data.ok && data.helper) {
        setHelperStatus(data.helper);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchDevices = async () => {
    try {
      const res = await fetch("/api/gaming/freefire/devices");
      const data = await res.json();
      if (data.ok) {
        if (data.devices) setDevices(data.devices);
        if (data.helper) setHelperStatus(data.helper);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchCoPilotConfig = async () => {
    try {
      const res = await fetch("/api/gaming/freefire/copilot/config");
      const data = await res.json();
      if (data.ok && data.config) {
        setCoPilotConfig(data.config);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleUpdateCoPilotConfig = async (updated: Partial<typeof coPilotConfig>) => {
    const next = { ...coPilotConfig, ...updated };
    setCoPilotConfig(next);
    try {
      await fetch("/api/gaming/freefire/copilot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated),
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleSwitchPilot = async (pilot: "boss" | "friday") => {
    try {
      const res = await fetch("/api/gaming/freefire/copilot/pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pilot }),
      });
      const data = await res.json();
      setStatusMsg(data.message);
      setCoPilotConfig((prev) => ({ ...prev, currentPilot: pilot }));
    } catch (err: any) {
      setStatusMsg("Switch failed: " + err.message);
    }
  };

  const handleTriggerAssist = async (assistType: string, gunType?: string) => {
    try {
      const res = await fetch("/api/gaming/freefire/copilot/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assistType, gunType }),
      });
      const data = await res.json();
      setStatusMsg(data.message || `Assist ${assistType} triggered!`);
    } catch (err: any) {
      setStatusMsg("Assist failed: " + err.message);
    }
  };

  const handleConnectWireless = async () => {
    if (!phoneIp.trim()) return;
    setConnecting(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/gaming/freefire/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip: phoneIp.trim(), port: Number(phonePort) || 5555 }),
      });
      const data = await res.json();
      setStatusMsg(data.message || (data.ok ? "Connected successfully!" : "Connection failed"));
      fetchDevices();
    } catch (err: any) {
      setStatusMsg("Error connecting: " + err.message);
    } finally {
      setConnecting(false);
    }
  };

  const handleJoinCustomRoom = async () => {
    if (!roomId.trim()) return;
    setJoiningRoom(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/gaming/freefire/custom-room/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: roomId.trim(),
          password: roomPassword.trim() || undefined,
          role: roomRole,
        }),
      });
      const data = await res.json();
      setStatusMsg(data.message || "Custom Room command sent!");
    } catch (err: any) {
      setStatusMsg("Error: " + err.message);
    } finally {
      setJoiningRoom(false);
    }
  };

  const handleExecuteAction = async (action: string, gunType?: string) => {
    try {
      const res = await fetch("/api/gaming/freefire/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, gunType }),
      });
      const data = await res.json();
      setStatusMsg(data.details || `Action ${action} executed!`);
    } catch (err: any) {
      setStatusMsg("Action failed: " + err.message);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setSelectedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRunAnalysis = async () => {
    setAnalyzing(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/gaming/freefire/post-match-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerTag,
          customRoomId: roomId || "Custom 4v4",
          gameplayNotes: "Competitive custom match review",
          matchFramesBase64: selectedImage ? [selectedImage] : undefined,
        }),
      });
      const data = await res.json();
      if (data.ok && data.report) {
        setAnalysisReport(data.report);
      }
    } catch (err: any) {
      setStatusMsg("Analysis failed: " + err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-slate-900/95 border border-amber-500/40 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-amber-950/40 via-slate-900 to-amber-950/40 border-b border-amber-500/30">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/20 rounded-xl border border-amber-500/40 text-amber-400">
              <Gamepad2 className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <h2 className="text-xl font-black text-amber-300 tracking-wider flex items-center gap-2 uppercase">
                FRIDAY Esports AI Coach & Duo Bot
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  CO-PILOT READY
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                WiFi ADB Auto-Player • Duo Co-Play Assist • Live Spectator • Multimodal Weakness Analyzer
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center border-b border-slate-800 bg-slate-950/60 px-6 gap-2 pt-2 overflow-x-auto">
          {[
            { id: "connect", label: "1. Phone ADB", icon: Smartphone },
            { id: "copilot", label: "2. AI Co-Pilot (Duo Play)", icon: Bot },
            { id: "custom_room", label: "3. Custom Room", icon: Eye },
            { id: "actions", label: "4. Combat Macros", icon: Crosshair },
            { id: "analysis", label: "5. AI Breakdown", icon: Sparkles },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                  isActive
                    ? "border-amber-400 text-amber-300 bg-amber-500/10 rounded-t-lg"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-slate-200">
          {statusMsg && (
            <div className="p-3 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-300 text-xs flex items-center gap-2">
              <Activity className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* TAB: AI CO-PILOT & DUO PLAY */}
          {activeTab === "copilot" && (
            <div className="space-y-6">
              {/* Pilot Status Card */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  className={`p-5 rounded-2xl border transition-all ${
                    coPilotConfig.currentPilot === "boss"
                      ? "bg-amber-950/30 border-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.2)]"
                      : "bg-slate-950/60 border-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2.5 font-bold text-slate-100">
                      <UserCheck className="w-5 h-5 text-amber-400" />
                      <span>👑 Boss in Control</span>
                    </div>
                    {coPilotConfig.currentPilot === "boss" && (
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        ACTIVE PILOT
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mb-4">
                    Aap game screen touch karke character run & fight kar rahe hain. Friday background me heal & gloo support degi.
                  </p>
                  <button
                    onClick={() => handleSwitchPilot("boss")}
                    disabled={coPilotConfig.currentPilot === "boss"}
                    className="w-full py-2 bg-slate-800 hover:bg-slate-700 disabled:bg-amber-500/20 disabled:text-amber-300 text-slate-200 text-xs font-bold rounded-xl border border-white/10 transition"
                  >
                    {coPilotConfig.currentPilot === "boss" ? "✓ Boss is Controlling" : "Take Over (Boss Hand)"}
                  </button>
                </div>

                <div
                  className={`p-5 rounded-2xl border transition-all ${
                    coPilotConfig.currentPilot === "friday"
                      ? "bg-purple-950/30 border-purple-400 shadow-[0_0_20px_rgba(168,85,247,0.2)]"
                      : "bg-slate-950/60 border-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2.5 font-bold text-slate-100">
                      <Bot className="w-5 h-5 text-purple-400" />
                      <span>🤖 Friday Autonomous Takeover</span>
                    </div>
                    {coPilotConfig.currentPilot === "friday" && (
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40">
                        FRIDAY DRIVING
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mb-4">
                    Jab aap haath hata lenge, Friday joystick handle karke character ko safe zone me daudayegi aur loot karegi.
                  </p>
                  <button
                    onClick={() => handleSwitchPilot("friday")}
                    disabled={coPilotConfig.currentPilot === "friday"}
                    className="w-full py-2 bg-purple-600 hover:bg-purple-500 disabled:bg-purple-500/20 disabled:text-purple-300 text-white text-xs font-bold rounded-xl border border-purple-500/30 transition shadow-lg"
                  >
                    {coPilotConfig.currentPilot === "friday" ? "✓ Friday is Driving" : "Let Friday Play (Auto Run)"}
                  </button>
                </div>
              </div>

              {/* Duo Task Division Toggles */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-amber-400" />
                  Duo Task Division (Aap Run Karo, Friday Support Kare!)
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  {/* Auto-Heal */}
                  <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-xl flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                        <Heart className="w-4 h-4 text-emerald-400" />
                        <span>Auto-Heal Assist</span>
                      </div>
                      <p className="text-slate-400 leading-relaxed text-[11px]">
                        Fight ke dauran jaise hi aapki HP 50% se kam hogi, Friday automatically Medkit press karegi.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={coPilotConfig.autoHealOnDamage}
                      onChange={(e) => handleUpdateCoPilotConfig({ autoHealOnDamage: e.target.checked })}
                      className="w-5 h-5 accent-amber-500 rounded mt-0.5 cursor-pointer"
                    />
                  </div>

                  {/* Panic Gloo */}
                  <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-xl flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                        <Shield className="w-4 h-4 text-blue-400" />
                        <span>Panic Gloo Wall Assist</span>
                      </div>
                      <p className="text-slate-400 leading-relaxed text-[11px]">
                        Enemy ki heavy gunfire padte hi Friday instant 0.09s me Sit-up 360 Gloo Wall deploy karegi.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={coPilotConfig.autoGlooOnDamage}
                      onChange={(e) => handleUpdateCoPilotConfig({ autoGlooOnDamage: e.target.checked })}
                      className="w-5 h-5 accent-amber-500 rounded mt-0.5 cursor-pointer"
                    />
                  </div>

                  {/* Auto Drag Assist */}
                  <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-xl flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                        <Flame className="w-4 h-4 text-red-400" />
                        <span>Auto Drag Headshot Assist</span>
                      </div>
                      <p className="text-slate-400 leading-relaxed text-[11px]">
                        Aap character ko move & align karenge, crosshair red hote hi Friday fire drag execute karegi.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={coPilotConfig.autoShootOnTarget}
                      onChange={(e) => handleUpdateCoPilotConfig({ autoShootOnTarget: e.target.checked })}
                      className="w-5 h-5 accent-amber-500 rounded mt-0.5 cursor-pointer"
                    />
                  </div>

                  {/* AFK Auto-Takeover */}
                  <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-xl flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                        <Bot className="w-4 h-4 text-purple-400" />
                        <span>AFK Auto-Takeover (Idle Handover)</span>
                      </div>
                      <p className="text-slate-400 leading-relaxed text-[11px]">
                        Jab aap 3 second tak phone nahi chhuenge, Friday character ko safe zone me daudana shuru karegi.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={coPilotConfig.afkTakeover}
                      onChange={(e) => handleUpdateCoPilotConfig({ afkTakeover: e.target.checked })}
                      className="w-5 h-5 accent-amber-500 rounded mt-0.5 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Real-time Voice & Trigger Hotkeys */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  ⚡ Live Assist Hotkeys (Tap or Say to Friday)
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <button
                    onClick={() => handleTriggerAssist("shoot")}
                    className="p-3 bg-red-950/40 border border-red-500/40 hover:bg-red-900/40 rounded-xl text-left transition space-y-1"
                  >
                    <div className="text-red-400 font-bold text-xs flex items-center gap-1.5">
                      <Crosshair className="w-4 h-4" /> Shoot / Drag!
                    </div>
                    <div className="text-[10px] text-slate-400">"Friday, Fire now!"</div>
                  </button>

                  <button
                    onClick={() => handleTriggerAssist("gloo")}
                    className="p-3 bg-blue-950/40 border border-blue-500/40 hover:bg-blue-900/40 rounded-xl text-left transition space-y-1"
                  >
                    <div className="text-blue-400 font-bold text-xs flex items-center gap-1.5">
                      <Shield className="w-4 h-4" /> Panic Gloo!
                    </div>
                    <div className="text-[10px] text-slate-400">"Friday, Gloo dalo!"</div>
                  </button>

                  <button
                    onClick={() => handleTriggerAssist("heal")}
                    className="p-3 bg-emerald-950/40 border border-emerald-500/40 hover:bg-emerald-900/40 rounded-xl text-left transition space-y-1"
                  >
                    <div className="text-emerald-400 font-bold text-xs flex items-center gap-1.5">
                      <Heart className="w-4 h-4" /> Apply Medkit!
                    </div>
                    <div className="text-[10px] text-slate-400">"Friday, Heal karo!"</div>
                  </button>

                  <button
                    onClick={() => handleTriggerAssist("takeover")}
                    className="p-3 bg-purple-950/40 border border-purple-500/40 hover:bg-purple-900/40 rounded-xl text-left transition space-y-1"
                  >
                    <div className="text-purple-400 font-bold text-xs flex items-center gap-1.5">
                      <Bot className="w-4 h-4" /> Auto Run Safe!
                    </div>
                    <div className="text-[10px] text-slate-400">"Friday, Take over!"</div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: CONNECT */}
          {activeTab === "connect" && (
            <div className="space-y-6">
              {/* Tarika B (Zero-ADB Android Helper Banner) */}
              <div className="bg-gradient-to-r from-emerald-950/50 via-slate-900 to-cyan-950/50 border border-emerald-500/40 rounded-2xl p-6 shadow-xl space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-3 bg-emerald-500/20 rounded-xl border border-emerald-500/40 text-emerald-400">
                      <Zap className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-emerald-300 flex items-center gap-2">
                        Tarika B: Zero-ADB Android Helper (Accessibility Bridge)
                        <span className="text-[10px] uppercase font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          RECOMMENDED
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400">
                        Zero Wi-Fi ADB • Works on 4G/5G Mobile Data • Direct Millisecond Screen In-Game Tap/Drag
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold px-3 py-1.5 rounded-xl border flex items-center gap-2 ${
                        helperStatus.connected
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.3)]"
                          : "bg-slate-800/80 text-slate-400 border-slate-700"
                      }`}
                    >
                      <div
                        className={`w-2.5 h-2.5 rounded-full ${
                          helperStatus.connected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
                        }`}
                      />
                      {helperStatus.connected
                        ? `🟢 Helper Connected (${helperStatus.count} Device)`
                        : "⚪ APK Standby (Waiting)"}
                    </span>
                  </div>
                </div>

                {/* 3 Step Setup Info */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl flex flex-col justify-between">
                    <div>
                      <div className="text-xs font-bold text-slate-300 mb-1">1️⃣ Step 1: Install APK</div>
                      <p className="text-[11px] text-slate-400 mb-2">
                        <b>FRIDAY Gaming Bridge</b> APK phone me download & install karein.
                      </p>
                    </div>
                    <a
                      href={getApiUrl("/api/gaming/freefire/helper/download")}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold transition w-full text-center"
                    >
                      <Upload className="w-3.5 h-3.5 rotate-180" /> Download APK
                    </a>
                  </div>
                  <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl">
                    <div className="text-xs font-bold text-slate-300 mb-1">2️⃣ Step 2: Accessibility ON</div>
                    <p className="text-[11px] text-slate-400">
                      Phone Settings ➔ Accessibility ➔ <b>FRIDAY Gaming Bridge</b> ko <b>ON</b> karein (Touch permission).
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl">
                    <div className="text-xs font-bold text-slate-300 mb-1">3️⃣ Step 3: Connect & Play</div>
                    <p className="text-[11px] text-slate-400">
                      App me Render URL daal kar <b>Connect</b> karein — Phir Free Fire open karke maze lein!
                    </p>
                  </div>
                </div>

                {/* Instant Gesture Test Controls */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-500/20">
                  <span className="text-xs font-semibold text-slate-300">Quick In-Game Test:</span>
                  <button
                    onClick={() => handleTriggerAssist("drag_headshot", "smg")}
                    className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold transition flex items-center gap-1.5"
                  >
                    <Crosshair className="w-3.5 h-3.5" /> Test Auto-Drag Headshot
                  </button>
                  <button
                    onClick={() => handleTriggerAssist("quick_gloo")}
                    className="px-3 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs font-bold transition flex items-center gap-1.5"
                  >
                    <Shield className="w-3.5 h-3.5" /> Test 360 Sit-up Gloo
                  </button>
                  <button
                    onClick={() => handleTriggerAssist("heal")}
                    className="px-3 py-1.5 bg-green-500/20 hover:bg-green-500/30 text-green-300 border border-green-500/40 rounded-lg text-xs font-bold transition flex items-center gap-1.5"
                  >
                    <Heart className="w-3.5 h-3.5" /> Test Auto Medkit
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Wireless ADB Box (Alternative) */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-5 space-y-4">
                  <h3 className="text-base font-bold text-amber-300 flex items-center gap-2">
                    <Wifi className="w-5 h-5 text-amber-400" />
                    Option 2: Wireless WiFi ADB Connect (Developer Mode)
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Apne phone me <b>Developer Options → Wireless Debugging</b> ON karein aur IP & Port enter karein.
                  </p>

                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="text-xs text-slate-400 block mb-1">Phone IP Address</label>
                      <input
                        type="text"
                        value={phoneIp}
                        onChange={(e) => setPhoneIp(e.target.value)}
                        placeholder="e.g. 192.168.1.15"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="w-24">
                      <label className="text-xs text-slate-400 block mb-1">Port</label>
                      <input
                        type="text"
                        value={phonePort}
                        onChange={(e) => setPhonePort(e.target.value)}
                        placeholder="5555"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <button
                    onClick={handleConnectWireless}
                    disabled={connecting}
                    className="w-full py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl text-sm transition flex items-center justify-center gap-2 shadow-lg disabled:opacity-50"
                  >
                    {connecting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                    {connecting ? "Connecting..." : "Pair & Connect ADB"}
                  </button>
                </div>

                {/* Connected Devices List */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-slate-200 flex items-center gap-2">
                      <Smartphone className="w-5 h-5 text-emerald-400" />
                      Active Endpoints & Handsets
                    </h3>
                    <button
                      onClick={fetchDevices}
                      className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
                      title="Refresh Devices"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {helperStatus.connected && (
                      <div className="flex items-center justify-between p-3 bg-emerald-950/30 border border-emerald-500/40 rounded-xl">
                        <div className="flex items-center gap-3">
                          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                          <div>
                            <div className="text-sm font-semibold text-emerald-300">Android Accessibility Bridge</div>
                            <div className="text-xs text-slate-400">
                              {helperStatus.count} Handset(s) • Zero-ADB Native Touch
                            </div>
                          </div>
                        </div>
                        <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                          ONLINE
                        </span>
                      </div>
                    )}

                    {devices.length === 0 && !helperStatus.connected ? (
                      <p className="text-xs text-slate-500 italic">No devices connected yet. Launch FRIDAY Helper APK or connect WiFi ADB.</p>
                    ) : (
                      devices.map((dev, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-3 bg-slate-900/90 border border-slate-800 rounded-xl"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                            <div>
                              <div className="text-sm font-semibold text-slate-200">{dev.model || dev.id}</div>
                              <div className="text-xs text-slate-400 uppercase">
                                Type: {dev.type} • Status: {dev.status}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                            ADB ONLINE
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: CUSTOM ROOM */}
          {activeTab === "custom_room" && (
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-6 space-y-5 max-w-xl mx-auto">
              <h3 className="text-base font-bold text-amber-300 flex items-center gap-2">
                <Eye className="w-5 h-5 text-amber-400" />
                Custom Match Spectator / Player Automation
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Room ID aur Password enter karein. FRIDAY game me automatically custom room find karegi aur Spectate slot me baith kar match monitor karegi.
              </p>

              <div className="space-y-3">
                <div>
                  <label className="text-xs text-slate-400 block mb-1">Custom Room ID</label>
                  <input
                    type="text"
                    value={roomId}
                    onChange={(e) => setRoomId(e.target.value)}
                    placeholder="e.g. 8839219"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1">Room Password (Optional)</label>
                  <input
                    type="text"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    placeholder="e.g. 1234"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1">Role in Custom</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setRoomRole("spectate")}
                      className={`p-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition ${
                        roomRole === "spectate"
                          ? "bg-amber-500/20 border-amber-400 text-amber-300"
                          : "bg-slate-900 border-slate-800 text-slate-400"
                      }`}
                    >
                      <Eye className="w-4 h-4" />
                      Spectate (Coach Mode)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRoomRole("player")}
                      className={`p-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition ${
                        roomRole === "player"
                          ? "bg-amber-500/20 border-amber-400 text-amber-300"
                          : "bg-slate-900 border-slate-800 text-slate-400"
                      }`}
                    >
                      <Crosshair className="w-4 h-4" />
                      Player (Autonomous Bot)
                    </button>
                  </div>
                </div>
              </div>

              <button
                onClick={handleJoinCustomRoom}
                disabled={joiningRoom || !roomId.trim()}
                className="w-full py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl text-sm transition flex items-center justify-center gap-2 shadow-lg disabled:opacity-50"
              >
                {joiningRoom ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {joiningRoom ? "Entering Custom Room..." : "Join Custom Room Now"}
              </button>
            </div>
          )}

          {/* TAB: FAST COMBAT MACROS */}
          {activeTab === "actions" && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                Direct in-game touch synthesized actions with humanized non-linear bezier curves:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <button
                  onClick={() => handleExecuteAction("drag_headshot", "shotgun")}
                  className="p-4 bg-slate-950/80 border border-slate-800 hover:border-amber-500 rounded-xl text-left space-y-2 group transition"
                >
                  <div className="p-2 bg-red-500/20 text-red-400 w-fit rounded-lg group-hover:scale-110 transition">
                    <Crosshair className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-slate-200">M1887 / Shotgun Drag</div>
                  <div className="text-xs text-slate-400">Fast 420px J-curve upward drag (70ms)</div>
                </button>

                <button
                  onClick={() => handleExecuteAction("drag_headshot", "smg")}
                  className="p-4 bg-slate-950/80 border border-slate-800 hover:border-amber-500 rounded-xl text-left space-y-2 group transition"
                >
                  <div className="p-2 bg-amber-500/20 text-amber-400 w-fit rounded-lg group-hover:scale-110 transition">
                    <Zap className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-slate-200">MP40 / SMG Red Dot Drag</div>
                  <div className="text-xs text-slate-400">Smooth 320px vertical tracking (110ms)</div>
                </button>

                <button
                  onClick={() => handleExecuteAction("quick_gloo")}
                  className="p-4 bg-slate-950/80 border border-slate-800 hover:border-amber-500 rounded-xl text-left space-y-2 group transition"
                >
                  <div className="p-2 bg-blue-500/20 text-blue-400 w-fit rounded-lg group-hover:scale-110 transition">
                    <Shield className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-slate-200">360 Sit-up Gloo Wall</div>
                  <div className="text-xs text-slate-400">Gloo + Crouch + Ground Drag (95ms)</div>
                </button>

                <button
                  onClick={() => handleExecuteAction("jump_shot")}
                  className="p-4 bg-slate-950/80 border border-slate-800 hover:border-amber-500 rounded-xl text-left space-y-2 group transition"
                >
                  <div className="p-2 bg-emerald-500/20 text-emerald-400 w-fit rounded-lg group-hover:scale-110 transition">
                    <Activity className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-slate-200">Jump Drag Shot</div>
                  <div className="text-xs text-slate-400">Jump apex synchronization headshot</div>
                </button>
              </div>
            </div>
          )}

          {/* TAB: MATCH ANALYSIS & WEAKNESS BREAKDOWN */}
          {activeTab === "analysis" && (
            <div className="space-y-6">
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="text-base font-bold text-amber-300 flex items-center gap-2">
                      <Sparkles className="w-5 h-5 text-amber-400" />
                      Multimodal Gemini Vision Coach Report
                    </h3>
                    <p className="text-xs text-slate-400">
                      Upload screenshot or click analyze for instant weakness detection & sensitivity tuning.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-2 transition">
                      <Upload className="w-4 h-4" />
                      Upload Frame
                      <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                    </label>
                    <button
                      onClick={handleRunAnalysis}
                      disabled={analyzing}
                      className="px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl text-xs transition flex items-center gap-2 disabled:opacity-50"
                    >
                      {analyzing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
                      {analyzing ? "Analyzing..." : "Generate AI Breakdown"}
                    </button>
                  </div>
                </div>

                {selectedImage && (
                  <div className="flex items-center gap-3 p-2 bg-slate-900 rounded-lg border border-slate-800">
                    <img src={selectedImage} alt="Match Frame" className="h-14 w-24 object-cover rounded-md" />
                    <span className="text-xs text-emerald-400">Screenshot staged for AI Vision Inspection</span>
                  </div>
                )}
              </div>

              {analysisReport && (
                <div className="space-y-6 animate-fade-in">
                  {/* Coach Audio Speech Box */}
                  <div className="p-4 bg-gradient-to-r from-amber-950/50 to-slate-900 border border-amber-500/40 rounded-xl space-y-2">
                    <div className="text-xs font-bold text-amber-400 flex items-center gap-2 uppercase tracking-wider">
                      <Sparkles className="w-4 h-4" />
                      FRIDAY Coach Voice Briefing (Hinglish)
                    </div>
                    <p className="text-sm text-slate-200 italic leading-relaxed">
                      "{analysisReport.coachAudioSummaryHinglish}"
                    </p>
                  </div>

                  {/* Weaknesses List */}
                  <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-4">
                    <h4 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      Detected Mistakes & Weaknesses
                    </h4>
                    <div className="space-y-3">
                      {analysisReport.weaknesses?.map((w: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-amber-300">{w.category}</span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                                w.severity === "High"
                                  ? "bg-red-500/20 text-red-400 border border-red-500/30"
                                  : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                              }`}
                            >
                              {w.severity} Severity
                            </span>
                          </div>
                          <p className="text-xs text-slate-300">{w.description}</p>
                          <div className="text-xs text-emerald-400 flex items-center gap-1.5 pt-1">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span><b>Fix:</b> {w.actionableFix}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Sensitivity & HUD Settings */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Sensitivity */}
                    <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-3">
                      <h4 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                        <Sliders className="w-4 h-4 text-amber-400" />
                        Recommended Sensitivity (Settings)
                      </h4>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">General:</span>
                          <span className="font-bold text-amber-300">
                            {analysisReport.sensitivityRecommendations?.general}
                          </span>
                        </div>
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">Red Dot:</span>
                          <span className="font-bold text-amber-300">
                            {analysisReport.sensitivityRecommendations?.redDot}
                          </span>
                        </div>
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">2x Scope:</span>
                          <span className="font-bold text-amber-300">
                            {analysisReport.sensitivityRecommendations?.scope2x}
                          </span>
                        </div>
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">4x Scope:</span>
                          <span className="font-bold text-amber-300">
                            {analysisReport.sensitivityRecommendations?.scope4x}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 italic pt-1">
                        {analysisReport.sensitivityRecommendations?.reasoning}
                      </p>
                    </div>

                    {/* HUD & Button Setup */}
                    <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-3">
                      <h4 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                        <Crosshair className="w-4 h-4 text-emerald-400" />
                        Custom HUD & Button Size Advice
                      </h4>
                      <div className="space-y-2 text-xs">
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">Fire Button Size:</span>
                          <span className="font-bold text-emerald-300">
                            {analysisReport.hudAdvice?.fireButtonSize}
                          </span>
                        </div>
                        <div className="p-2.5 bg-slate-900 rounded-lg flex justify-between">
                          <span className="text-slate-400">Gloo Wall Slot:</span>
                          <span className="font-bold text-emerald-300">
                            {analysisReport.hudAdvice?.glooWallPlacement}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
