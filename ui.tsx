import os from "os";
import fs from "node:fs";
import path from "node:path";
import React, { useEffect, useRef, useState } from "react";
import { useKeyboard, useRenderer } from "@opentui/react";
import type { ScrollBoxRenderable } from "@opentui/core";
import { AppConfig, PermissionMode, getCpuModelName, loadModels, activateModelProfile, saveConfig, type ModelProfile } from "./config";
import { UniversalModelServer } from "./server";
import { TOOLS_SCHEMA, AgentToolRuntime, safeParseArgs } from "./tools";
import { SessionManager, SavedSession } from "./session_manager";
import { CommandPaletteModal } from "./command_palette";
import { SessionSwitcherModal } from "./session_modal";
import { FindModal, type FindMatch } from "./find_modal";
import { ModelSwitcherModal } from "./model_modal";
import { getTheme, setTheme, themeNames, themes } from "./theme";

interface Props { cfg: AppConfig; server: UniversalModelServer; onOpenSetup: () => void; }
type ToolItem = { id: string; category: "cmd" | "read" | "search" | "other"; label: string; detail: string; durationSec: number; };
type FeedEntry =
  | { id: string; kind: "user"; text: string; time: string; tokens: number }
  | { id: string; kind: "queued"; text: string; sender: string }
  | { id: string; kind: "thought"; text: string; statusLabel: string; durationSec: number; collapsed: boolean; streaming: boolean }
  | { id: string; kind: "action_group"; items: ToolItem[]; expanded: boolean }

  | { id: string; kind: "patch_card"; filePath: string; lines: { num: string; sign: " " | "-" | "+"; text: string }[]; expanded: boolean; status?: string }
  | { id: string; kind: "cmd_card"; command: string; output: string; expanded: boolean }
  | { id: string; kind: "prose"; text: string; tokens: number; promptTokens: number; durationSec: number; tps: number; time: string; streaming: boolean };

const PERM_OPTIONS: { value: PermissionMode; label: string; desc: string; color: string }[] = [
  { value: "ask", label: "Ask for approval", desc: "Always ask to edit external files and use the internet", color: "#facc15" },
  { value: "semi", label: "Approve for me", desc: "Only ask for actions detected as potentially unsafe", color: "#38bdf8" },
  { value: "full", label: "Full access", desc: "Unrestricted access to the internet and any file on your computer", color: "#f87171" }
];
const nowTime = () => new Date().toTimeString().slice(0, 8);
function formatGroupedSummary(items: ToolItem[]): string {
  const reads = items.filter((i) => i.category === "read").length;
  const searches = items.filter((i) => i.category === "search").length;
  const cmds = items.filter((i) => i.category === "cmd").length;
  const parts: string[] = [];
  if (reads > 0) parts.push(`→ Explored: ${reads} ${reads === 1 ? "read" : "reads"}`);
  if (searches > 0) parts.push(`→ Searched: ${searches} ${searches === 1 ? "query" : "queries"}`);
  if (cmds > 0) parts.push(`→ Ran: ${cmds} ${cmds === 1 ? "command" : "commands"}`);
  for (const o of items.filter((i) => i.category === "other")) parts.push(`→ ${o.label}`);
  return parts.join("   ");
}

function InlineRichText({ text, fg = getTheme().focus }: { text: string; fg?: string }) {
  const t = getTheme();
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return (
    <text fg={fg}>
      {tokens.map((tok, i) => {
        if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) return <span key={i} bg={t.border} fg="#38bdf8">{" "}{tok.slice(1, -1)}{" "}</span>;
        if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) return <span key={i} fg="#ffffff"><b>{tok.slice(2, -2)}</b></span>;
        if (tok.startsWith("*") && tok.endsWith("*") && tok.length >= 2) return <span key={i} fg={t.textSoft}><i>{tok.slice(1, -1)}</i></span>;
        return <span key={i}>{tok}</span>;
      })}
    </text>
  );
}

function MarkdownBlock({ text, fg = getTheme().focus }: { text: string; fg?: string }) {
  const t = getTheme();
  const blocks = text.split(/(```[\s\S]*?```|```[\s\S]*$)/g);
  return (
    <box flexDirection="column">
      {blocks.map((block, bIdx) => {
        if (!block) return null;
        if (block.startsWith("```")) {
          const lines = block.replace(/^```[^\n]*\n?/, "").replace(/```\s*$/, "").split("\n");
          const langMatch = block.match(/^```([a-zA-Z0-9_-]+)/);
          const lang = langMatch ? langMatch[1] : "text";
          return (
            <box key={bIdx} marginTop={1} marginBottom={1} backgroundColor={t.panel} border borderStyle="rounded" borderColor={t.border} paddingLeft={1} paddingRight={1} flexDirection="column">
              <text fg={t.textMute}>{lang}</text>
              {lines.map((cLine, cIdx) => <text key={cIdx} fg="#a5f3fc">{cLine || " "}</text>)}
            </box>
          );
        }
        return (
          <box key={bIdx} flexDirection="column">
            {block.split("\n").map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <box key={lIdx} height={1} />;
              if (trimmed.startsWith("### ")) return <text key={lIdx} fg="#38bdf8" marginTop={1}><b>{trimmed.slice(4)}</b></text>;
              if (trimmed.startsWith("## ")) return <text key={lIdx} fg="#38bdf8" marginTop={1}><b>{trimmed.slice(3)}</b></text>;
              if (trimmed.startsWith("# ")) return <text key={lIdx} fg="#ffffff" marginTop={1}><b>{trimmed.slice(2)}</b></text>;
              if (trimmed.startsWith("> ")) return <box key={lIdx} border={["left"]} borderStyle="single" borderColor={t.textFaint} paddingLeft={1}><InlineRichText text={trimmed.slice(2)} fg={t.textDim} /></box>;
              const m = line.match(/^(\s*)([-*•]|\d+\.)\s+(.*)$/);
              if (m) return <box key={lIdx} paddingLeft={1 + Math.floor((m[1]?.length || 0) / 2)} flexDirection="row"><text fg="#d97757">{m[2].endsWith(".") ? m[2] : "•"} </text><InlineRichText text={m[3]} fg={fg} /></box>;
              return <InlineRichText key={lIdx} text={line} fg={fg} />;
            })}
          </box>
        );
      })}
    </box>
  );
}

export function OpenDexTUI({ cfg: initialCfg, server: initialServer, onOpenSetup }: Props) {
  const renderer = useRenderer();
  // Snapshot of the active theme; a /theme switch bumps themeTick to
  // re-render every surface from the new token values.
  const t = getTheme();
  const [, setThemeTick] = useState(0);
  // cfg/server become state so a model switch can replace them in place;
  // every closure below rebinds on re-render, submitRef carries the latest
  // handleSubmit to queue drains.
  const [cfg, setCfg] = useState(initialCfg);
  const [server, setServer] = useState(initialServer);
  const [showModels, setShowModels] = useState(false);
  const [modelProfiles, setModelProfiles] = useState<ModelProfile[]>([]);
  const [perm, setPerm] = useState<PermissionMode>(cfg.defaultPermission);
  const [permOpen, setPermOpen] = useState(false);
  const [thinking, setThinking] = useState(Boolean(cfg.enableThinkingByDefault));
  const [sandboxOn, setSandboxOn] = useState(Boolean(cfg.sandboxEnabled));
  const [sandboxPath, setSandboxPath] = useState(cfg.sandboxDir || process.cwd());
  const [busy, setBusy] = useState(false);
  const [serverReady, setServerReady] = useState(false);
  const [bootText, setBootText] = useState("Preparing OpenDex...");
  const [tick, setTick] = useState(0);
  const [lastTps, setLastTps] = useState("ready");
  const [ctxUsed, setCtxUsed] = useState(0);
  const [inputKey, setInputKey] = useState(0);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [showSessions, setShowSessions] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showFind, setShowFind] = useState(false);
  const [sessionTitle, setSessionTitle] = useState("New session");
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>([]);
  const [slashQuery, setSlashQuery] = useState("");
  const [slashIdx, setSlashIdx] = useState(0);
  const [permChoiceIdx, setPermChoiceIdx] = useState(0);
  const [pendingApproval, setPendingApproval] = useState<{ title: string; detail: string; resolve: (ok: boolean) => void } | null>(null);

  const isBusyRef = useRef(false);
  const promptQueueRef = useRef<{ id: string; text: string; sender: string }[]>([]);
  const submitRef = useRef<((text: string, fromQueueId?: string) => void) | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const sessionIdRef = useRef(`session-${Date.now()}`);
  const sessionTitleRef = useRef("New session");
  const sessionMgrRef = useRef(new SessionManager());
  const toolRuntimeRef = useRef(new AgentToolRuntime(cfg));
  const buildSystemPrompt = (notes = "") => toolRuntimeRef.current.getSystemPrompt(notes);
  const messagesRef = useRef<any[]>([buildSystemPrompt("")]);
  const feedScrollRef = useRef<ScrollBoxRenderable | null>(null);

  // Background-task completions arrive as queued prompts. The handler only
  // closes over stable refs, so it is assigned once in the mount effect.
  const handleBgComplete = (task: any) => {
    const msg = `[BACKGROUND TASK COMPLETED] Task "${task.title}" finished in ${task.durationText}. Use background_output with task_id="${task.id}" to get results.`;
    const qId = `${Date.now()}-${Math.random()}-bg`;
    if (isBusyRef.current) {
      promptQueueRef.current.push({ id: qId, text: msg, sender: cfg.userName || "user" });
      setFeed((f) => [...f, { id: qId, kind: "queued", text: msg, sender: cfg.userName || "user" }]);
    } else if (submitRef.current) {
      submitRef.current(msg);
    }
  };

  const syncContextCount = () => {
    const effectiveCtx = Math.min(cfg.contextSize, 12000);
    const maxChars = Math.max(3000, (effectiveCtx - 700) * 3.5);
    while (messagesRef.current.length > 3 && JSON.stringify(messagesRef.current).length > maxChars) messagesRef.current.splice(1, 1);
    const rawLen = messagesRef.current.reduce((a, m) => a + (typeof m.content === "string" ? m.content.length : JSON.stringify(m.content || "").length), 0);
    setCtxUsed(Math.min(effectiveCtx, Math.ceil(rawLen / 3.8)));
  };

  useEffect(() => {
    syncContextCount();
    toolRuntimeRef.current.onBgComplete = handleBgComplete;

    let mounted = true;
    server.start((m: string) => { if (mounted) setBootText(m); }).then(() => { if (mounted) setServerReady(true); }).catch((e: any) => { if (mounted) setBootText(`Error: ${e?.message || e}`); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => {
      setTick((t) => t + 1);
      setFeed((f) =>
        f.map((item) =>
          item.kind === "thought" && item.streaming && !item.text.trim()
            ? { ...item, durationSec: Number((item.durationSec + 0.11).toFixed(2)) }
            : item
        )
      );
    }, 110);
    return () => clearInterval(id);
  }, [busy]);

  const stopGeneration = () => {
    stopRequestedRef.current = true;
    try { activeAbortRef.current?.abort(); } catch {}
    activeAbortRef.current = null;
    isBusyRef.current = false; setBusy(false);
    // Advance the queue: handleSubmit resets the stop flag, so the next
    // queued prompt still runs after an explicit interrupt.
    if (promptQueueRef.current.length > 0 && submitRef.current) {
      const nextItem = promptQueueRef.current.shift()!;
      setTimeout(() => submitRef.current?.(nextItem.text, nextItem.id), 40);
    }
  };
  const shutdownAll = () => { stopGeneration(); try { server.stop(); } catch {} try { renderer.destroy(); } catch {} process.exit(0); };
  const requestApproval = (t: string, d: string) => perm === "full" ? Promise.resolve(true) : new Promise<boolean>((r) => setPendingApproval({ title: t, detail: d, resolve: r }));
  const startNewSession = () => { sessionIdRef.current = `session-${Date.now()}`; sessionTitleRef.current = "New session"; setSessionTitle("New session"); messagesRef.current = [buildSystemPrompt("")]; syncContextCount();
 setFeed([]); };
  const deleteSessionById = (id: string) => { sessionMgrRef.current.deleteSession(id); setSavedSessions(sessionMgrRef.current.listSessions()); if (id === sessionIdRef.current) startNewSession(); };
  const forkSession = () => { const id = `session-${Date.now()}`, t = `${sessionTitleRef.current} (fork)`; sessionIdRef.current = id; sessionTitleRef.current = t; setSessionTitle(t); sessionMgrRef.current.saveSession(id, t, messagesRef.current, feed, toolRuntimeRef.current.sessionNotes); };
  const undoLastTurn = () => { if (messagesRef.current.length > 1) messagesRef.current.pop(); if (messagesRef.current.length > 1 && messagesRef.current[messagesRef.current.length - 1]?.role === "user") messagesRef.current.pop(); syncContextCount();
 setFeed((f) => f.slice(0, Math.max(0, f.length - 2))); };
  // /retry: cut the whole last turn (user msg + any tool/assistant turns after
  // it) and resubmit the original prompt via submitRef — handleSubmit is
  // declared after this point, same pattern as handleBgComplete.
  const retryLastTurn = () => {
    setSlashQuery(""); setSlashIdx(0);
    if (isBusyRef.current) {
      setFeed((f) => [...f, { id: `${Date.now()}-rb`, kind: "action_group", expanded: false, items: [{ id: "rb1", category: "other", label: "Can't retry while a turn is running — ESC to stop first.", detail: "", durationSec: 0 }] }]);
      return;
    }
    const msgs = messagesRef.current;
    let lastUserIdx = -1;
    for (let i = msgs.length - 1; i >= 1; i--) {
      const m = msgs[i];
      if (m?.role === "user" && typeof m.content === "string" && m.content.trim()) { lastUserIdx = i; break; }
    }
    if (lastUserIdx === -1) {
      setFeed((f) => [...f, { id: `${Date.now()}-rb0`, kind: "action_group", expanded: false, items: [{ id: "rb0", category: "other", label: "Nothing to retry yet — no user prompt in this session.", detail: "", durationSec: 0 }] }]);
      return;
    }
    const text = String(msgs[lastUserIdx].content);
    messagesRef.current = msgs.slice(0, lastUserIdx); syncContextCount();
    setFeed((f) => {
      const idxs: number[] = [];
      f.forEach((x, i) => { if (x.kind === "user") idxs.push(i); });
      const last = idxs.length ? idxs[idxs.length - 1] : -1;
      return last === -1 ? f : f.slice(0, last);
    });
    if (submitRef.current) submitRef.current(text);
  };
  const showBackgroundTasks = () => {
    const tasks = Object.values(toolRuntimeRef.current.bgTasks);
    if (tasks.length === 0) {
      setFeed((f) => [...f, { id: `${Date.now()}-tk0`, kind: "action_group", expanded: false, items: [{ id: "tk0", category: "other", label: "No background tasks yet.", detail: "", durationSec: 0 }] }]);
      return;
    }
    setFeed((f) => [...f, {
      id: `${Date.now()}-tk`,
      kind: "action_group",
      expanded: true,
      items: tasks.map((t, i) => ({
        id: `tk${i}`,
        category: "other" as const,
        label: `${t.status === "running" ? "●" : "✓"} ${t.title}`,
        detail: t.status === "running"
          ? `running · ${Math.round((Date.now() - t.startMs) / 1000)}s elapsed`
          : `done · ${t.output.slice(0, 100).replace(/\s+/g, " ")}`,
        durationSec: t.status === "running" ? Math.round((Date.now() - t.startMs) / 1000) : 0
      }))
    }]);
  };
  const exportSession = (rawArg: string) => {
    const lines: string[] = [];
    lines.push(`# ${sessionTitleRef.current}`, "", `- Exported: ${new Date().toISOString()}`, `- Model: ${cfg.modelDisplayName} (${cfg.backendRuntime})`, `- Messages: ${messagesRef.current.length}`, "", "---", "");
    for (const m of messagesRef.current) {
      if (m?.role === "system") continue;
      const who = m?.role === "user" ? "User" : m?.role === "assistant" ? "OpenDex" : "Tool";
      if (m?.role === "tool") { lines.push(`**${who}** (tool_call_id: ${m.tool_call_id || "?"})`, "", "```", String(m.content || ""), "```", ""); continue; }
      if (Array.isArray(m?.tool_calls) && m.tool_calls.length > 0) {
        if (m.content) lines.push(`**${who}**`, "", String(m.content));
        for (const tc of m.tool_calls) lines.push("", `> tool \`${tc.function?.name || "?"}\` — \`${tc.function?.arguments || ""}\``);
        lines.push("");
        continue;
      }
      lines.push(`**${who}**`, "", String(m.content || ""), "");
    }
    const slug = (sessionTitleRef.current || "session").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).toLowerCase() || "session";
    const arg = (rawArg || "").trim().replace(/^["']|["']$/g, "");
    const target = arg
      ? path.resolve(arg.endsWith(".md") ? arg : `${arg}.md`)
      : path.join(cfg.opendexDir, "exports", `${slug}-${Date.now()}.md`);
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, lines.join("\n"), "utf8");
      setFeed((f) => [...f, { id: `${Date.now()}-ex`, kind: "action_group", expanded: true, items: [{ id: "ex1", category: "other", label: `Exported session → ${target}`, detail: `${messagesRef.current.length} messages · ${lines.length} lines`, durationSec: 0 }] }]);
    } catch (e: any) {
      setFeed((f) => [...f, { id: `${Date.now()}-exe`, kind: "action_group", expanded: true, items: [{ id: "ex1", category: "other", label: `Export failed: ${e?.message || e}`, detail: "", durationSec: 0 }] }]);
    }
  };
  // /find: pure extraction over the feed — full (unclipped) tool output is
  // searchable, matches carry before/hit/after for in-row highlighting.
  const searchFeed = (q: string): FindMatch[] => {
    const query = q.trim().toLowerCase();
    if (!query) return [];
    const out: FindMatch[] = [];
    const push = (entryId: string, kind: FindMatch["kind"], hay: string) => {
      if (out.length >= 50) return;
      const idx = hay.toLowerCase().indexOf(query);
      if (idx === -1) return;
      const start = Math.max(0, idx - 24);
      const end = Math.min(hay.length, idx + query.length + 40);
      out.push({
        entryId, kind,
        before: `${start > 0 ? "…" : ""}${hay.slice(start, idx)}`.replace(/\s+/g, " "),
        hit: hay.slice(idx, idx + query.length),
        after: `${hay.slice(idx + query.length, end)}${end < hay.length ? "…" : ""}`.replace(/\s+/g, " ")
      });
    };
    for (const item of feed) {
      if (item.kind === "user" || item.kind === "queued") push(item.id, item.kind, item.text);
      else if (item.kind === "thought") { if (item.text) push(item.id, "thought", item.text); if (item.statusLabel) push(item.id, "thought", item.statusLabel); }
      else if (item.kind === "prose") push(item.id, "prose", item.text);
      else if (item.kind === "action_group") { for (const it of item.items) push(item.id, "action_group", `${it.label} ${it.detail}`); }
      else if (item.kind === "patch_card") push(item.id, "patch_card", `${item.filePath} ${item.lines.map((l) => l.text).join("\n")}`);
      else if (item.kind === "cmd_card") push(item.id, "cmd_card", `${item.command}\n${item.output}`);
    }
    return out;
  };
  // Jump = expand the target (matches are searchable inside collapsed
  // cards), then scroll it into view once layout settles.
  const jumpToFeedEntry = (entryId: string) => {
    setFeed((f) => f.map((x): FeedEntry => {
      if (x.id !== entryId) return x;
      if (x.kind === "thought") return { ...x, collapsed: false };
      if (x.kind === "patch_card" || x.kind === "cmd_card" || x.kind === "action_group") return { ...x, expanded: true };
      return x;
    }));
    setTimeout(() => { feedScrollRef.current?.scrollChildIntoView(entryId, { align: "nearest", inset: 1 }); }, 30);
  };
  const openModelSwitcher = () => { setModelProfiles(loadModels()); setShowModels(true); };
  // /theme: list presets, or switch the module theme and force a full
  // re-render; the choice persists to config.json for next boot.
  const switchTheme = (arg: string) => {
    const name = arg.trim().toLowerCase();
    const current = cfg.theme || "zinc";
    if (!name) {
      setFeed((f) => [...f, {
        id: `${Date.now()}-th`,
        kind: "action_group",
        expanded: true,
        items: [
          ...themeNames().map((n, i) => ({ id: `th${i}`, category: "other" as const, label: `${n === current ? "●" : "○"} ${n}`, detail: n === current ? "current" : "", durationSec: 0 })),
          { id: "thx", category: "other", label: "Switch with /theme <name>", detail: "", durationSec: 0 }
        ]
      }]);
      return;
    }
    if (!themes[name]) {
      setFeed((f) => [...f, { id: `${Date.now()}-thx`, kind: "action_group", expanded: false, items: [{ id: "thx1", category: "other", label: `Unknown theme "${name}" — try: ${themeNames().join(", ")}`, detail: "", durationSec: 0 }] }]);
      return;
    }
    setTheme(name);
    const newCfg = { ...cfg, theme: name };
    setCfg(newCfg);
    try { saveConfig(newCfg); } catch {}
    setThemeTick((x) => x + 1);
    setFeed((f) => [...f, { id: `${Date.now()}-ths`, kind: "action_group", expanded: false, items: [{ id: "ths1", category: "other", label: `Theme → ${name}`, detail: "saved to config.json", durationSec: 0 }] }]);
  };
  // Hot model switch: persist the profile, retire the old server process,
  // and boot a fresh UniversalModelServer - no TUI restart, session kept.
  const switchModelProfile = async (m: ModelProfile) => {
    if (isBusyRef.current || !serverReady) {
      setFeed((f) => [...f, { id: `${Date.now()}-mw`, kind: "action_group", expanded: false, items: [{ id: "mw1", category: "other", label: serverReady ? "Model switch unavailable while a turn is running — ESC first." : "Still booting the current model — wait for Ready.", detail: "", durationSec: 0 }] }]);
      return;
    }
    isBusyRef.current = true; setBusy(true);
    try {
      const newCfg = activateModelProfile(cfg, m);
      setCfg(newCfg);
      // Mirror what a full restart would build: fresh cfg on the runtime,
      // sandbox state re-applied from the profile.
      toolRuntimeRef.current.cfg = newCfg;
      toolRuntimeRef.current.setSandbox(newCfg.sandboxEnabled, newCfg.sandboxDir);
      setSandboxOn(newCfg.sandboxEnabled);
      setSandboxPath(newCfg.sandboxDir);
      try { server.stop(); } catch {}
      // Wait for the old listener to actually go away so the new server's
      // health probe cannot attach to the dying process.
      for (let i = 0; i < 20; i++) { if (!(await server.isHealthy())) break; await Bun.sleep(100); }
      const next = new UniversalModelServer(newCfg);
      setServer(next);
      setServerReady(false); setBootText(`Switching to ${m.name}...`);
      await next.start((msg: string) => setBootText(msg));
      setServerReady(true);
      setFeed((f) => [...f, { id: `${Date.now()}-ms`, kind: "action_group", expanded: true, items: [{ id: "ms1", category: "other", label: `Switched model → ${m.name}`, detail: `${m.backendRuntime} · ${m.checkpointFormat} · ctx ${m.contextSize} · gpu-layers ${m.gpuLayers}`, durationSec: 0 }] }]);
    } catch (e: any) {
      setBootText(`Error: ${e?.message || e}`);
      setFeed((f) => [...f, { id: `${Date.now()}-mse`, kind: "action_group", expanded: true, items: [{ id: "mse1", category: "other", label: `Model switch failed: ${e?.message || e}`, detail: "Run /setup to reconfigure.", durationSec: 0 }] }]);
    } finally {
      isBusyRef.current = false; setBusy(false);
      if (!stopRequestedRef.current && promptQueueRef.current.length > 0 && submitRef.current) {
        const nextItem = promptQueueRef.current.shift()!;
        setTimeout(() => submitRef.current?.(nextItem.text, nextItem.id), 40);
      }
    }
  };

  const applySandbox = (enabled: boolean, dir?: string) => {
    const targetDir = dir ? dir.trim().replace(/^["']|["']$/g, "") : sandboxPath;
    toolRuntimeRef.current.setSandbox(enabled, targetDir);
    setSandboxOn(enabled);
    if (dir) setSandboxPath(toolRuntimeRef.current.cfg.sandboxDir);
    setFeed((f) => [
      ...f,
      {
        id: `${Date.now()}-sb`,
        kind: "action_group",
        expanded: false,
        items: [{
          id: "sb1",
          category: "other",
          label: enabled ? `Sandbox locked to ${toolRuntimeRef.current.cfg.sandboxDir}` : "Sandbox OFF — full system access enabled (permission bits still active)",
          detail: "",
          durationSec: 0
        }]
      }
    ]);
  };
  const runCompact = async () => {
    if (isBusyRef.current) return;
    isBusyRef.current = true; setBusy(true);
    const ctrl = new AbortController(); activeAbortRef.current = ctrl;
    try {
      const { compacted, summary } = await sessionMgrRef.current.compactMessages(messagesRef.current, server.baseUrl, cfg.modelDisplayName, ctrl.signal);
      messagesRef.current = compacted; syncContextCount();

      setFeed((f) => [...f, { id: `${Date.now()}-c`, kind: "action_group", expanded: true, items: [{ id: "c1", category: "other", label: "Compacted session context", detail: summary, durationSec: 0 }] }]);
    } catch (e: any) {
      if (e?.name !== "AbortError") setFeed((f) => [...f, { id: `${Date.now()}-ce`, kind: "action_group", expanded: false, items: [{ id: "ce1", category: "other", label: `Compact failed: ${e?.message || e}`, detail: "", durationSec: 0 }] }]);
    } finally { activeAbortRef.current = null; isBusyRef.current = false; setBusy(false);
      if (!stopRequestedRef.current && promptQueueRef.current.length > 0 && submitRef.current) {
        const nextItem = promptQueueRef.current.shift()!;
        setTimeout(() => submitRef.current?.(nextItem.text, nextItem.id), 40);
      } }
  };

  const SLASH_COMMANDS = [
    { cmd: "/clear", desc: "Clear session", run: startNewSession },
    { cmd: "/compact", desc: "Compact session", run: runCompact },
    { cmd: "/copy", desc: "Copy last assistant message", run: () => { const last = [...messagesRef.current].reverse().find((m) => m.role === "assistant" && m.content); if (!last) return; const txt = String(last.content); const p = process.platform === "darwin" ? Bun.spawn(["pbcopy"], { stdin: "pipe" }) : process.platform === "win32" ? Bun.spawn(["clip"], { stdin: "pipe" }) : Bun.spawn(["sh", "-c", "command -v wl-copy >/dev/null && wl-copy || xclip -selection clipboard"], { stdin: "pipe" }); p.stdin.write(txt); p.stdin.end(); } },
    { cmd: "/prompt", desc: "Show ~/.opendex/system_prompt.md path & reload", run: () => { messagesRef.current[0] = buildSystemPrompt(toolRuntimeRef.current.sessionNotes); setFeed((f) => [...f, { id: `${Date.now()}-pr`, kind: "action_group", expanded: true, items: [{ id: "pr1", category: "other", label: `Reloaded safeguards from ${cfg.opendexDir}/system_prompt.md`, detail: String(messagesRef.current[0]?.content || "").slice(0, 240), durationSec: 0 }] }]); } },
    { cmd: "/delete-session", desc: "Delete current session", run: () => deleteSessionById(sessionIdRef.current) },
    { cmd: "/find", desc: "Find in feed (ctrl+f)", run: () => setShowFind(true) },
    { cmd: "/theme", desc: "Switch color theme (/theme <name>)", run: () => switchTheme("") },
    { cmd: "/fork", desc: "Fork session", run: forkSession },
    { cmd: "/mode", desc: "Cycle permission mode", run: () => setPermOpen(true) },
    { cmd: "/model", desc: "Add or switch AI model", run: openModelSwitcher },
    { cmd: "/sandbox", desc: "Set sandbox dir (/sandbox <DIR> or /sandbox off)", run: () => applySandbox(!sandboxOn) },
    { cmd: "/new", desc: "Start new session", run: startNewSession },
    { cmd: "/sessions", desc: "Switch session", run: () => { setSavedSessions(sessionMgrRef.current.listSessions()); setShowSessions(true); } },
    { cmd: "/tasks", desc: "List background tasks", run: showBackgroundTasks },
    { cmd: "/setup", desc: "Open settings", run: onOpenSetup },
    { cmd: "/think", desc: "Toggle thinking mode", run: () => setThinking((v) => !v) },
    { cmd: "/undo", desc: "Undo previous message", run: undoLastTurn },
    { cmd: "/retry", desc: "Retry last prompt", run: retryLastTurn },
    { cmd: "/exit", desc: "Quit & stop server", run: shutdownAll },
    { cmd: "/export", desc: "Export session as markdown (/export <PATH>)", run: () => exportSession("") }
  ];
  const filteredSlash = slashQuery.startsWith("/") ? SLASH_COMMANDS.filter((s) => s.cmd.startsWith(slashQuery.toLowerCase()) || s.desc.toLowerCase().includes(slashQuery.slice(1).toLowerCase())) : [];

  useKeyboard((key) => {
    if (pendingApproval) {
      if (key.name === "left") { setPermChoiceIdx((i) => Math.max(0, i - 1)); return; }
      if (key.name === "right") { setPermChoiceIdx((i) => Math.min(2, i + 1)); return; }
      if (key.ctrl && key.name === "f") { setPerm("full"); const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(true); return; }
      if (key.name === "return") {
        const r = pendingApproval.resolve; setPendingApproval(null);
        if (permChoiceIdx === 1) setPerm("full");
        const allow = permChoiceIdx !== 2; setPermChoiceIdx(0); r(allow); return;
      }
      if (key.name === "y") { const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(true); }
      else if (key.name === "escape" || key.name === "n") { const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(false); }
      return;
    }
    if (key.name === "escape") {
      if (filteredSlash.length > 0) { setSlashQuery(""); setInputKey((k) => k + 1); return; }
      if (showPalette) { setShowPalette(false); return; }
      if (showSessions) { setShowSessions(false); return; }
      if (showFind) { setShowFind(false); return; }
      if (showModels) { setShowModels(false); return; }
      if (permOpen) { setPermOpen(false); return; }
      if (isBusyRef.current) { stopGeneration(); return; }
    }
    if (filteredSlash.length > 0 && key.name === "down") { setSlashIdx((i) => Math.min(filteredSlash.length - 1, i + 1)); return; }
    if (filteredSlash.length > 0 && key.name === "up") { setSlashIdx((i) => Math.max(0, i - 1)); return; }
    if (key.ctrl && key.name === "q") { shutdownAll(); return; }
    if (key.ctrl && key.name === "o") { onOpenSetup(); return; }
    if (key.ctrl && key.name === "t") { setThinking((v) => !v); return; }
    if (key.ctrl && key.name === "k") { runCompact(); return; }
    if (key.ctrl && key.name === "s") { setSavedSessions(sessionMgrRef.current.listSessions()); setShowSessions((v) => !v); return; }
    if (key.ctrl && key.name === "p") { setShowPalette((v) => !v); return; }
    if (key.ctrl && key.name === "f") { setShowFind((v) => !v); return; }
    if (key.ctrl && key.name === "n") { startNewSession(); return; }
  });

  const handleSubmit = async (raw: string, fromQueueId?: string) => {
    const text = (raw || "").trim();
    if (filteredSlash.length > 0 && filteredSlash[slashIdx]) { const c = filteredSlash[slashIdx]; setSlashQuery(""); setSlashIdx(0); setInputKey((k) => k + 1); c.run(); return; }
    setSlashQuery("");
    if (!text) return;
    if (isBusyRef.current) {
      if (fromQueueId) {
        // a drain race fired us while another turn already restarted —
        // put the prompt back; the active turn's finally block re-drains it
        promptQueueRef.current.push({ id: fromQueueId, text, sender: cfg.userName || "user" });
        return;
      }
      setInputKey((k) => k + 1);
      const qId = `${Date.now()}-${Math.random()}-q`;
      promptQueueRef.current.push({ id: qId, text, sender: cfg.userName || "user" });
      setFeed((f) => [...f, { id: qId, kind: "queued", text, sender: cfg.userName || "user" }]);
      return;
    }
    if (fromQueueId) {
      setFeed((f) => f.filter((x) => x.id !== fromQueueId));
    }
    setInputKey((k) => k + 1);
    if (text === "/exit" || text === "/quit") { shutdownAll(); return; }
    if (text === "/model") { openModelSwitcher(); return; }
    if (text === "/setup") { onOpenSetup(); return; }
    if (text === "/sandbox" || text.startsWith("/sandbox ")) {
      const arg = text.slice(8).trim();
      if (!arg) applySandbox(!sandboxOn);
      else if (arg.toLowerCase() === "off" || arg.toLowerCase() === "false") applySandbox(false);
      else if (arg.toLowerCase() === "on" || arg.toLowerCase() === "true") applySandbox(true);
      else applySandbox(true, arg);
      return;
    }
    if (text === "/think") { setThinking((v) => !v); return; }
    if (text === "/compact") { runCompact(); return; }
    if (text === "/new" || text === "/clear") { startNewSession(); return; }
    if (text === "/delete-session") { deleteSessionById(sessionIdRef.current); return; }
    if (text === "/fork") { forkSession(); return; }
    if (text === "/find") { setShowFind(true); return; }
    if (text === "/theme" || text.startsWith("/theme ")) { switchTheme(text.slice(6)); return; }
    if (text === "/undo") { undoLastTurn(); return; }
    if (text === "/retry") { retryLastTurn(); return; }
    if (text === "/sessions") { setSavedSessions(sessionMgrRef.current.listSessions()); setShowSessions(true); return; }
    if (text === "/tasks") { showBackgroundTasks(); return; }
    if (text === "/export" || text.startsWith("/export ")) { exportSession(text.slice(8)); return; }

    stopRequestedRef.current = false; isBusyRef.current = true; setBusy(true);
    const cleanSnapshot = [...messagesRef.current];
    if (sessionTitleRef.current === "New session") { const t = text.slice(0, 42); sessionTitleRef.current = t; setSessionTitle(t); }
    setFeed((f) => [...f, { id: `${Date.now()}-u`, kind: "user", text, time: nowTime(), tokens: Math.max(1, Math.ceil(text.length / 4)) }]);
    messagesRef.current.push({ role: "user", content: text }); syncContextCount();


    try {
      let turnIndex = 0;
      while (!stopRequestedRef.current) {
        const startT = performance.now();
        const promptEst = Math.floor(JSON.stringify(messagesRef.current).length / 4);
        const thoughtId = `${Date.now()}-${Math.random()}-t`, proseId = `${Date.now()}-${Math.random()}-p`;
        const initLabel = turnIndex === 0 ? "Analyzing prompt..." : "Thinking...";
        setFeed((f) => [...f, { id: thoughtId, kind: "thought", text: "", statusLabel: initLabel, durationSec: 0, collapsed: false, streaming: true }]);
        turnIndex++;

        const abortCtrl = new AbortController(); activeAbortRef.current = abortCtrl;
        const resp = await fetch(`${server.baseUrl}/v1/chat/completions`, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: abortCtrl.signal,
          body: JSON.stringify({ model: cfg.modelDisplayName, messages: messagesRef.current, tools: TOOLS_SCHEMA, stream: true, max_tokens: cfg.maxTokens, temperature: thinking ? 1.0 : 0.6, top_p: thinking ? 0.95 : 0.8, reasoning_format: "auto", chat_template_kwargs: { enable_thinking: thinking } })
        });
        if (!resp.ok || !resp.body) { const eb = await resp.text().catch(() => ""); throw new Error(`HTTP ${resp.status}${eb ? `: ${eb.slice(0, 160)}` : ""}`); }
        const reader = resp.body.getReader(), decoder = new TextDecoder();
        let buffer = "", rawStream = "", structuredThought = "", thoughtText = "", fullText = "", tokens = 0, proseMounted = false, thoughtStartT = startT;
        const toolMap: Record<number, { id: string; name: string; arguments: string }> = {};

        while (true) {
          const { done, value } = await reader.read();
          if (done || stopRequestedRef.current) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n"); buffer = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data: ") || trimmed === "data: [DONE]") continue;
            let parsed: any; try { parsed = JSON.parse(trimmed.slice(6)); } catch { continue; }
            const delta = parsed.choices?.[0]?.delta; if (!delta) continue;
            const rChunk = delta.reasoning_content ?? delta.reasoning ?? "";
            if (rChunk) { if (!structuredThought) thoughtStartT = performance.now(); structuredThought += rChunk; thoughtText = structuredThought; tokens++; }
            if (delta.content) {
              rawStream += delta.content; tokens++;
              const oIdx = rawStream.indexOf("<think>"), cIdx = rawStream.indexOf("</think>");
              if (oIdx !== -1 && cIdx === -1) { thoughtText = structuredThought + rawStream.slice(oIdx + 7); fullText = rawStream.slice(0, oIdx); }
              else if (oIdx !== -1 && cIdx !== -1) { thoughtText = structuredThought + rawStream.slice(oIdx + 7, cIdx); fullText = (rawStream.slice(0, oIdx) + rawStream.slice(cIdx + 8)).replace(/^\s+/, ""); }
              else if (cIdx !== -1) { thoughtText = structuredThought + rawStream.slice(0, cIdx); fullText = rawStream.slice(cIdx + 8).replace(/^\s+/, ""); }
              else { fullText = rawStream; }
            }
            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                tokens++; const idx = tc.index ?? 0;
                if (!toolMap[idx]) toolMap[idx] = { id: tc.id || `call_${idx}`, name: "", arguments: "" };
                if (tc.function?.name) toolMap[idx].name += tc.function.name;
                if (tc.function?.arguments) toolMap[idx].arguments += tc.function.arguments;
              }
            }
            const el = Number(((performance.now() - startT) / 1000).toFixed(1));
            const thoughtEl = Number(((performance.now() - thoughtStartT) / 1000).toFixed(1));
            const sp = Number((tokens / Math.max(0.05, el)).toFixed(1));
            const activeToolName = Object.values(toolMap)[0]?.name;
            const nextStatus = thoughtText.trim() ? "" : activeToolName ? `Preparing ${activeToolName}...` : initLabel;
            setFeed((f) => f.map((item) => item.id === thoughtId && item.kind === "thought" ? { ...item, text: thoughtText, statusLabel: nextStatus, durationSec: thoughtEl } : item));
            if (fullText.trim()) {
              if (!proseMounted) {
                proseMounted = true;
                setFeed((f) => [...f.map((item) => item.id === thoughtId && item.kind === "thought" ? { ...item, collapsed: true, streaming: false } : item), { id: proseId, kind: "prose", text: fullText, tokens, promptTokens: promptEst, durationSec: el, tps: sp, time: nowTime(), streaming: true }]);
              } else {
                setFeed((f) => f.map((item) => item.id === proseId && item.kind === "prose" ? { ...item, text: fullText, tokens, durationSec: el, tps: sp } : item));
              }
            }
            await new Promise((r) => setTimeout(r, 0));
          }
        }

        const totalSec = Number(((performance.now() - startT) / 1000).toFixed(1));
        const finalTps = Number((tokens / Math.max(0.05, totalSec)).toFixed(1));
        setLastTps(`${finalTps} t/s`);

        setFeed((f) =>
          f
            .filter((item) => !(item.id === thoughtId && item.kind === "thought" && !item.text.trim()))
            .map((item) =>
              item.id === thoughtId && item.kind === "thought"
                ? { ...item, collapsed: true, streaming: false, statusLabel: "" }
                : item.id === proseId && item.kind === "prose"
                ? { ...item, streaming: false, tokens, durationSec: totalSec, tps: finalTps, time: nowTime() }
                : item
            )
        );

        const toolList = Object.values(toolMap);
        if (toolList.length > 0 && !stopRequestedRef.current) {
          messagesRef.current.push({ role: "assistant", content: fullText || "", tool_calls: toolList.map((t) => { const p = safeParseArgs(t.arguments); return { id: t.id, type: "function", function: { name: t.name, arguments: p.err ? "{}" : JSON.stringify(p.args) } }; }) });
          for (const tc of toolList) {
            if (stopRequestedRef.current) break;
            const parsed = safeParseArgs(tc.arguments);
            let toolOutput = "";
            if (parsed.err) {
              toolOutput = `JSON Error: ${parsed.err}. Retry with valid JSON.`;
            } else {
              const isCmdTool = tc.name.includes("powershell") || tc.name.includes("python") || tc.name.includes("shell");
              const isPatchTool = tc.name.includes("write") || tc.name.includes("edit") || tc.name.includes("patch");
              const askPermFn = async (desc: string, isSafeRead: boolean, detail?: string) => (perm === "full" || (perm === "semi" && isSafeRead)) ? true : requestApproval(desc, detail || "");
              const logActionFn = (label: string, detail?: string, durationSec?: number) => {
                const cat: ToolItem["category"] = isCmdTool ? "cmd" : tc.name.includes("read") || tc.name.includes("search_files") || tc.name.includes("tree") || tc.name.includes("diary") ? "read" : tc.name.includes("web") || tc.name.includes("browse") || tc.name.includes("download") ? "search" : "other";
                const newItem: ToolItem = { id: `${Date.now()}-${Math.random()}`, category: cat, label, detail: detail || "", durationSec: durationSec || 0 };
                setFeed((f) => { const last = f[f.length - 1]; return last && last.kind === "action_group" ? [...f.slice(0, -1), { ...last, items: [...last.items, newItem] }] : [...f, { id: `${Date.now()}-g`, kind: "action_group", items: [newItem], expanded: false }]; });
              };
              let logged = false;
              const tStart = performance.now();
              // Streaming edit preview: show the intended diff before the tool
              // runs - and before the permission prompt - for edit/write calls.
              let previewCardId: string | null = null;
              if (tc.name === "edit_file" || tc.name === "write_file") {
                const pvArgs: any = parsed.args || {};
                const oldStr = tc.name === "edit_file" ? String(pvArgs.old_text ?? "") : "";
                const newStr = String(tc.name === "edit_file" ? (pvArgs.new_text ?? "") : (pvArgs.content ?? ""));
                const pvLines = toolRuntimeRef.current.buildNumberedDiff(oldStr, newStr);
                if (pvLines.length > 0) {
                  previewCardId = `${Date.now()}-${Math.random()}-pv`;
                  const pvPath = String(pvArgs.path || "");
                  const pvId = previewCardId;
                  setFeed((f) => [...f, { id: pvId, kind: "patch_card", filePath: pvPath, lines: pvLines, expanded: true, status: "✎ applying" }]);
                }
              }
              toolOutput = await toolRuntimeRef.current.execute(tc.name, parsed.args, askPermFn, () => {}, (l, d, s) => { logged = true; if (!isCmdTool && !isPatchTool) logActionFn(l, d, s); }, () => {});
              const rich = toolRuntimeRef.current.lastRichEvent;
              const richPatch = rich && rich.kind === "patch" && rich.lines.length > 0 ? rich : null;
              if (previewCardId) {
                // Reconcile the preview in place: applied card replaces it, a
                // denied/failed run keeps it but marks the failure.
                const pvId = previewCardId;
                setFeed((f) => f.map((x) => {
                  if (x.id !== pvId || x.kind !== "patch_card") return x;
                  return richPatch
                    ? { ...x, status: "", filePath: richPatch.path, lines: richPatch.lines }
                    : { ...x, status: "✗ failed" };
                }));
              } else if (richPatch) {
                setFeed((f) => [...f, { id: `${Date.now()}-${Math.random()}-p`, kind: "patch_card", filePath: richPatch.path, lines: richPatch.lines, expanded: true }]);
              } else if (isCmdTool) {
                const cmdText = String(parsed.args?.command || parsed.args?.script || parsed.args?.code || tc.name).split("\n")[0];
                setFeed((f) => [...f, { id: `${Date.now()}-${Math.random()}-c`, kind: "cmd_card", command: cmdText, output: String(toolOutput || ""), expanded: false }]);
              } else if (!logged) {
                logActionFn(tc.name === "read_diary" ? "Read diary.md" : `Ran ${tc.name}`, toolOutput.slice(0, 120), Number(((performance.now() - tStart) / 1000).toFixed(2)));
              }
            }
            messagesRef.current.push({ role: "tool", tool_call_id: tc.id, content: String(toolOutput || "(no output)") });
            syncContextCount();

          }
        } else { if (fullText) messagesRef.current.push({ role: "assistant", content: fullText }); syncContextCount();
 break; }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || stopRequestedRef.current) {
        setFeed((f) => f.map((item) => item.kind === "prose" && item.streaming ? { ...item, streaming: false, text: (item.text || "") + "\n\n_[Stopped by user]_" } : item.kind === "thought" && item.streaming ? { ...item, streaming: false, collapsed: true } : item));
      } else {
        messagesRef.current = cleanSnapshot; syncContextCount();

        setFeed((f) => [...f.filter((x) => !(x.kind === "thought" && !x.text.trim())), { id: `${Date.now()}-err`, kind: "prose", text: `Error: ${err?.message || err}`, tokens: 0, promptTokens: 0, durationSec: 0, tps: 0, time: nowTime(), streaming: false }]);
      }
    } finally {
      activeAbortRef.current = null; isBusyRef.current = false; setBusy(false);
      if (!stopRequestedRef.current && promptQueueRef.current.length > 0 && submitRef.current) {
        const nextItem = promptQueueRef.current.shift()!;
        setTimeout(() => submitRef.current?.(nextItem.text, nextItem.id), 40);
      }
      setFeed((latest) => { sessionMgrRef.current.saveSession(sessionIdRef.current, sessionTitleRef.current, messagesRef.current, latest, toolRuntimeRef.current.sessionNotes); return latest; });
    }
  };

  submitRef.current = handleSubmit;
  const activePerm = PERM_OPTIONS.find((p) => p.value === perm)!;
  const effectiveCtx = Math.min(cfg.contextSize, 12000);

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={t.root}>
      <box height={1} width="100%" flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2} backgroundColor={t.panel}>
        <box flexDirection="row" alignItems="center">
          <box backgroundColor={t.border} paddingLeft={1} paddingRight={1} onMouseDown={() => { setSavedSessions(sessionMgrRef.current.listSessions()); setShowSessions((v) => !v); }}>
            <text fg={t.focus}><b>{sessionTitle}</b></text>
          </box>
          <box paddingLeft={1} paddingRight={1} onMouseDown={startNewSession}><text fg={t.textMute}><b>+</b></text></box>
          <text><span fg={t.borderStrong}> │ </span>{serverReady ? <span fg="#4ade80">● Ready ({getCpuModelName()})</span> : <span fg="#facc15">◌ {bootText}</span>}</text>
        </box>
        <text fg={t.textMute}>{lastTps}</text>
      </box>

      {showSessions && (
        <SessionSwitcherModal sessions={savedSessions} activeId={sessionIdRef.current} onClose={() => setShowSessions(false)} onDelete={deleteSessionById} onNewSession={startNewSession} onSelect={(s) => { sessionIdRef.current = s.id; sessionTitleRef.current = s.title; setSessionTitle(s.title); toolRuntimeRef.current.sessionNotes = s.notes || ""; messagesRef.current = s.messages; syncContextCount();
 setFeed(s.feed || []); }} />
      )}
      {showPalette && (
        <CommandPaletteModal onClose={() => setShowPalette(false)} commands={[
          { id: "sw", section: "Suggested", label: "Switch session", shortcut: "ctrl+s", action: () => { setSavedSessions(sessionMgrRef.current.listSessions()); setShowSessions(true); } },
          { id: "nw", section: "Suggested", label: "New session", shortcut: "ctrl+n", action: startNewSession },
          { id: "md", section: "Suggested", label: "Cycle permission mode", shortcut: "click pill", action: () => setPermOpen(true) },
          { id: "md2", section: "Suggested", label: "Add / switch AI model", shortcut: "/model", action: openModelSwitcher },
          { id: "fd", section: "Suggested", label: "Find in feed", shortcut: "ctrl+f", action: () => setShowFind(true) },
          { id: "th", section: "Session", label: "Switch color theme", shortcut: "/theme", action: () => switchTheme("") },
          { id: "sb2", section: "Suggested", label: sandboxOn ? "Disable sandbox (full computer access)" : "Enable workspace sandbox", shortcut: "/sandbox", action: () => applySandbox(!sandboxOn) },
          { id: "th", section: "Session", label: `Toggle thinking (${thinking ? "on" : "off"})`, shortcut: "ctrl+t", action: () => setThinking((v) => !v) },
          { id: "fk", section: "Session", label: "Fork session", action: forkSession },
          { id: "cp", section: "Session", label: "Compact session", shortcut: "ctrl+k", action: runCompact },
          { id: "ts", section: "Session", label: "List background tasks", action: showBackgroundTasks },
          { id: "un", section: "Session", label: "Undo previous message", action: undoLastTurn },
          { id: "ry", section: "Session", label: "Retry last prompt", action: retryLastTurn },
          { id: "ex", section: "Session", label: "Export session as markdown", action: () => exportSession("") },
          { id: "dl", section: "Session", label: "Delete current session", shortcut: "/delete-session", action: () => deleteSessionById(sessionIdRef.current) },
          { id: "qt", section: "Session", label: "Quit & stop server", shortcut: "ctrl+q", action: shutdownAll }
        ]} />
      )}
      {showFind && (
        <FindModal onSearch={searchFeed} onSelect={jumpToFeedEntry} onClose={() => setShowFind(false)} />
      )}
      {showModels && (
        <ModelSwitcherModal profiles={modelProfiles} activeId={cfg.activeModelId} onSelect={switchModelProfile} onAddNew={() => { setShowModels(false); onOpenSetup(); }} onClose={() => setShowModels(false)} />
      )}

      {permOpen && (
        <box position="absolute" bottom={7} left={2} width={64} backgroundColor={t.modal} border borderStyle="rounded" borderColor={t.borderStrong} padding={1} flexDirection="column" zIndex={40}>
          {PERM_OPTIONS.map((opt) => (
            <box key={opt.value} paddingLeft={1} backgroundColor={opt.value === perm ? t.border : t.modal} onMouseDown={() => { setPerm(opt.value); setPermOpen(false); }}>
              <text><span fg={opt.color}><b>{opt.label}</b></span><span fg={t.textMute}> — {opt.desc}</span></text>
            </box>
          ))}
        </box>
      )}

      <scrollbox ref={feedScrollRef} flexGrow={1} paddingLeft={2} paddingRight={2} paddingTop={1} stickyScroll stickyStart="bottom">
        {feed.length === 0 && (
          <box flexDirection="column" paddingLeft={1} paddingTop={2} paddingBottom={1}>
            <text fg={t.text}><b>{cfg.modelDisplayName}</b></text>
            <text fg={t.textMute} marginTop={1}>Ask anything to start · <span fg={t.text}>/</span> commands · <span fg={t.text}>ctrl+p</span> palette · <span fg={t.text}>ctrl+s</span> sessions</text>
          </box>
        )}
        {feed.map((item) => {
          if (item.kind === "queued") return (
            <box key={item.id} marginBottom={1} backgroundColor={t.panel} border={["left"]} borderStyle="single" borderColor="#a855f7" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column">
              <text fg={t.text}>{item.text}</text>
              <box marginTop={1} flexDirection="row" alignItems="center">
                <text fg={t.textMute}>{item.sender}  </text>
                <box backgroundColor="#7e22ce" paddingLeft={1} paddingRight={1}><text fg="#f3e8ff"><b>QUEUED</b></text></box>
              </box>
            </box>
          );
          if (item.kind === "user") return (
            <box key={item.id} marginBottom={1} border={["left"]} borderStyle="single" borderColor="#3b82f6" paddingLeft={2} flexDirection="column">
              <text fg={t.focus}>{item.text}</text>
              <text fg={t.textMute}>{item.time} • ~{item.tokens} toks</text>
            </box>
          );
          if (item.kind === "thought") {
            const durText = item.durationSec < 1 ? `${Math.max(6, Math.round(item.durationSec * 1000))}ms` : `${item.durationSec}s`;
            return (
              <box key={item.id} id={item.id} marginBottom={1} flexDirection="column">
                <box onMouseDown={() => setFeed((f) => f.map((x) => x.id === item.id && x.kind === "thought" ? { ...x, collapsed: !x.collapsed } : x))}>
                  {item.statusLabel && !item.text.trim()
                    ? <text fg={t.textMute}>◌ {item.statusLabel} ({durText})</text>
                    : <text fg="#d97757">Thought: {durText} <span fg={t.textMute}>{item.collapsed ? "▸" : "▾"}</span></text>}
                </box>
                {!item.collapsed && item.text.trim() && (
                  <box marginTop={1} border={["left"]} borderStyle="single" borderColor={t.borderStrong} paddingLeft={2} flexDirection="column">
                    <MarkdownBlock text={item.text.trim()} fg={t.textDim} />
                  </box>
                )}
              </box>
            );
          }
          if (item.kind === "action_group") return (
            <box key={item.id} id={item.id} marginBottom={1} flexDirection="column">
              <box onMouseDown={() => setFeed((f) => f.map((x) => x.id === item.id && x.kind === "action_group" ? { ...x, expanded: !x.expanded } : x))}>
                <text fg={t.textMute}>{formatGroupedSummary(item.items)} {item.expanded ? "▾" : "▸"}</text>
              </box>
              {item.expanded && (
                <box marginTop={1} border={["left"]} borderStyle="single" borderColor={t.border} paddingLeft={2} flexDirection="column">
                  {item.items.map((sub) => <text key={sub.id} fg={t.textMute}>• {sub.label} ({sub.durationSec}s){sub.detail ? `: ${sub.detail.length > 120 ? sub.detail.slice(0, 120) + "…" : sub.detail}` : ""}</text>)}
                </box>
              )}
            </box>
          );
          if (item.kind === "patch_card") return (
            <box key={item.id} id={item.id} marginBottom={1} backgroundColor={t.panel} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column">
              <box marginBottom={1} onMouseDown={() => setFeed((f) => f.map((x) => x.id === item.id && x.kind === "patch_card" ? { ...x, expanded: !x.expanded } : x))}>
                <text fg={t.textDim}>{item.status ? <span fg={item.status.startsWith("✗") ? "#f87171" : "#f59e0b"}><b>{item.status}</b></span> : "← Patched"} <span fg={t.text}><b>{item.filePath}</b></span> <span fg={t.textMute}>{item.expanded ? "▾" : "▸"}</span></text>
              </box>
              {item.expanded && item.lines.map((ln, idx) => (
                <box key={idx} height={1} backgroundColor={ln.sign === "-" ? "#2a1618" : ln.sign === "+" ? "#16261c" : t.panel} flexDirection="row">
                  <text fg={ln.sign === "-" ? "#f87171" : ln.sign === "+" ? "#4ade80" : t.textMute}>{ln.num} {ln.sign} </text>
                  <text fg={ln.sign === "-" ? "#fca5a5" : ln.sign === "+" ? "#86efac" : t.textSoft}>{ln.text}</text>
                </box>
              ))}
            </box>
          );
          if (item.kind === "cmd_card") return (
            <box key={item.id} id={item.id} marginBottom={1} backgroundColor={t.panel} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column">
              <box onMouseDown={() => setFeed((f) => f.map((x) => x.id === item.id && x.kind === "cmd_card" ? { ...x, expanded: !x.expanded } : x))}>
                <text><span fg={t.textMute}>⋮ </span><span fg={t.text}><b>{item.command}</b></span> <span fg={t.textMute}>{item.expanded ? "▾" : "▸"}</span></text>
              </box>
              {item.expanded && (
                <box marginTop={1} flexDirection="column">
                  {item.output.trim()
                    ? item.output.split("\n").slice(0, 14).map((oLine, idx) => <text key={idx} fg={t.textDim}>{oLine}</text>)
                    : <text fg={t.textMute}>(no output)</text>}
                  {item.output.trim() && item.output.split("\n").length > 14 && <text fg={t.textMute}>… +{item.output.split("\n").length - 14} more lines</text>}
                </box>
              )}
            </box>
          );
          return (
            <box key={item.id} id={item.id} marginBottom={1} flexDirection="column">
              <MarkdownBlock text={item.text} fg={t.focus} />
              {!item.streaming && <text marginTop={1}><span fg="#3b82f6">▣</span> <span fg={t.text}><b>{activePerm.label}</b></span> <span fg={t.textMute}>· {cfg.modelDisplayName} · {item.durationSec}s</span></text>}
            </box>
          );
        })}
      </scrollbox>

      {busy && (
        <box height={1} flexShrink={0} marginLeft={2} marginRight={2} flexDirection="row" alignItems="center" onMouseDown={stopGeneration}>
          <text>{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <span key={i} fg={Math.abs(i - (tick % 8)) === 0 ? "#60a5fa" : Math.abs(i - (tick % 8)) === 1 ? "#3b82f6" : t.textMute}>·</span>)}<span fg={t.text}>  <b>esc</b></span><span fg={t.textMute}> interrupt</span></text>
        </box>
      )}
      {filteredSlash.length > 0 && (
        <box position="absolute" bottom={7} left={2} right={2} backgroundColor={t.panel} border={["left"]} borderStyle="heavy" borderColor="#3b82f6" paddingTop={1} paddingBottom={1} flexDirection="column" zIndex={45}>
          {filteredSlash.map((item, idx) => (
            <box key={item.cmd} height={1} paddingLeft={2} paddingRight={2} backgroundColor={idx === slashIdx ? t.border : t.panel} flexDirection="row" onMouseDown={() => { setSlashQuery(""); setSlashIdx(0); setInputKey((k) => k + 1); item.run(); }}>
              <box width={22}><text fg={t.focus}><b>{item.cmd}</b></text></box>
              <text fg={idx === slashIdx ? t.text : t.textMute}>{item.desc}</text>
            </box>
          ))}
        </box>
      )}
      {pendingApproval && (
        <box marginLeft={2} marginRight={2} marginBottom={1} backgroundColor={t.panel} border={["left"]} borderStyle="heavy" borderColor="#f59e0b" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column">
          <text fg="#f59e0b"><b>△ Permission required</b></text>
          <text fg={t.text} marginTop={1} marginBottom={1}>$ {pendingApproval.detail || pendingApproval.title}</text>
          <box height={1} flexDirection="row" justifyContent="space-between" alignItems="center">
            <box flexDirection="row" alignItems="center">
              <box backgroundColor={permChoiceIdx === 0 ? "#1e3a5f" : t.panel} paddingLeft={1} paddingRight={1} marginRight={2} onMouseDown={() => { const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(true); }}>
                <text fg={permChoiceIdx === 0 ? "#60a5fa" : t.text}><b>Allow once</b></text>
              </box>
              <box backgroundColor={permChoiceIdx === 1 ? "#1e3a5f" : t.panel} paddingLeft={1} paddingRight={1} marginRight={2} onMouseDown={() => { setPerm("full"); const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(true); }}>
                <text fg={permChoiceIdx === 1 ? "#60a5fa" : t.text}>Always allow</text>
              </box>
              <box backgroundColor={permChoiceIdx === 2 ? "#3f1d1d" : t.panel} paddingLeft={1} paddingRight={1} onMouseDown={() => { const r = pendingApproval.resolve; setPendingApproval(null); setPermChoiceIdx(0); r(false); }}>
                <text fg={permChoiceIdx === 2 ? "#f87171" : t.text}>Reject</text>
              </box>
            </box>
            <text><span fg={t.text}><b>ctrl+f</b></span><span fg={t.textMute}> full</span></text>
          </box>
        </box>
      )}

      <box height={6} flexShrink={0} marginLeft={2} marginRight={2} marginBottom={1} flexDirection="column">
        <box height={5} flexShrink={0} backgroundColor={t.input} border={["left"]} borderStyle="heavy" borderColor={busy ? "#f59e0b" : "#3b82f6"} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column" justifyContent="space-between">
          <box height={1} flexDirection="row" alignItems="center">
            <input key={inputKey} flexGrow={1} focused={!permOpen && !showSessions && !showPalette && !showFind && !showModels && !pendingApproval} placeholder={busy ? "Queue another prompt while OpenDex works..." : 'Ask anything... "Fix broken tests"'} onInput={(v: string) => { setSlashQuery(v); setSlashIdx(0); }} onSubmit={handleSubmit} />
          </box>
          <box height={1} flexDirection="row" alignItems="center">
            <box onMouseDown={() => setPermOpen((v) => !v)}><text fg="#3b82f6"><b>{activePerm.label}</b></text></box>
            <text fg={t.textMute}> · </text>
            <text fg={t.focus}><b>{cfg.modelDisplayName}</b></text>
            <text fg={t.textMute}> {server.engineLabel} · </text>
            <box onMouseDown={() => setThinking((v) => !v)}><text fg={thinking ? "#f59e0b" : t.textMute}><b>{thinking ? "thinking" : "fast"}</b></text></box>
          </box>
        </box>
        <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
          <text fg={sandboxOn ? "#38bdf8" : t.textMute}>{sandboxOn ? `sandbox: ${sandboxPath}` : "sandbox: off (full access)"}</text>
          <text><span fg={t.textMute}>{(ctxUsed / 1000).toFixed(1)}K ({Math.min(100, Math.round((ctxUsed / Math.max(1, effectiveCtx)) * 100))}%)   </span><span fg={t.text}><b>ctrl+p</b></span><span fg={t.textMute}> commands</span></text>
        </box>
      </box>
    </box>
  );
}








