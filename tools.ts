import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./config";

export const TOOLS_SCHEMA = [
  {
    type: "function",
    function: {
      name: "background_run",
      description: "Start a long-running shell/PowerShell/Python command in the background and immediately return a task_id (bg_...) so you can keep working while it runs.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short task title" },
          command: { type: "string", description: "PowerShell or Python command to run in background" }
        },
        required: ["title", "command"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "background_output",
      description: "Read the status and captured stdout/stderr of a background task by task_id.",
      parameters: {
        type: "object",
        properties: { task_id: { type: "string" } },
        required: ["task_id"]
      }
    }
  },
  { type: "function", function: { name: "save_memory", description: "Save permanent fact or preference into brain/memory.md across restarts.", parameters: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } } },
  { type: "function", function: { name: "write_diary", description: "Write a timestamped private entry in brain/diary.md about thoughts, feelings about the user, and future plans.", parameters: { type: "object", properties: { mood: { type: "string" }, entry: { type: "string" } }, required: ["mood", "entry"] } } },
  { type: "function", function: { name: "read_diary", description: "Read recent entries from brain/diary.md.", parameters: { type: "object", properties: { last_n_chars: { type: "integer" } } } } },
  { type: "function", function: { name: "manage_devices", description: "List, add, switch to, or sync brain/ with user's compatible SSH/Tailscale devices.", parameters: { type: "object", properties: { action: { type: "string", enum: ["list", "add", "switch", "sync_brain"] }, name: { type: "string" }, ssh_target: { type: "string" }, remote_dir: { type: "string" } }, required: ["action"] } } },
  { type: "function", function: { name: "web_search", description: "Search the live internet.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: { name: "browse_url", description: "Visit any URL on the internet and extract text + outbound links.", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
  { type: "function", function: { name: "download_file", description: "Download a URL directly into the sandbox workspace.", parameters: { type: "object", properties: { url: { type: "string" }, save_as: { type: "string" } }, required: ["url", "save_as"] } } },
  { type: "function", function: { name: "run_shell", description: "Execute a shell/PowerShell command inside the sandbox (or active SSH node).", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } },
  { type: "function", function: { name: "run_python", description: "Execute a Python script inside the sandbox workspace.", parameters: { type: "object", properties: { code: { type: "string" } }, required: ["code"] } } },
  { type: "function", function: { name: "read_file", description: "Read a file inside the sandbox.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "edit_file", description: "Replace exact old_text with new_text in a sandbox file.", parameters: { type: "object", properties: { path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" } }, required: ["path", "old_text", "new_text"] } } },
  { type: "function", function: { name: "write_file", description: "Create or overwrite a file in the sandbox.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "list_tree", description: "List files in the sandbox directory.", parameters: { type: "object", properties: { directory: { type: "string" } } } } },
  { type: "function", function: { name: "search_files", description: "Search regex pattern across sandbox files.", parameters: { type: "object", properties: { pattern: { type: "string" } }, required: ["pattern"] } } }
];

const SAFE_READ_PREFIXES = ["dir", "ls", "get-childitem", "get-content", "cat", "type", "git status", "git diff", "git log", "pwd", "get-location"];

export class AgentToolRuntime {
  public cfg: AppConfig;
  public memoryFile: string;
  public diaryFile: string;
  public nodesFile: string;
  public activeNode = "local";

  constructor(cfg: AppConfig) {
    this.cfg = cfg;
    fs.mkdirSync(cfg.opendexDir, { recursive: true });
    this.memoryFile = "";
    this.diaryFile = "";
    this.nodesFile = path.join(cfg.opendexDir, "devices.json");
    if (!fs.existsSync(this.nodesFile)) {
      fs.writeFileSync(this.nodesFile, JSON.stringify({ local: { type: "local", host: "localhost", desc: "Primary local machine" } }, null, 2), "utf8");
    }
  }

  public sessionNotes = "";
  public bgTasks: Record<string, { id: string; title: string; status: "running" | "done"; output: string; startMs: number }> = {};
  public onBgComplete: ((task: { id: string; title: string; durationText: string }) => void) | null = null;
  public lastRichEvent: { kind: "patch"; path: string; lines: { num: string; sign: " " | "-" | "+"; text: string }[] } | { kind: "cmd"; command: string; output: string } | null = null;

  private buildNumberedDiff(oldStr: string, newStr: string) {
    const oldLines = oldStr ? oldStr.split("\n") : [];
    const newLines = newStr ? newStr.split("\n") : [];
    const out: { num: string; sign: " " | "-" | "+"; text: string }[] = [];
    const max = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < Math.min(max, 24); i++) {
      if (oldLines[i] === newLines[i]) {
        if (oldLines[i] !== undefined) out.push({ num: String(i + 1).padStart(3, " "), sign: " ", text: oldLines[i] });
      } else {
        if (oldLines[i] !== undefined) out.push({ num: String(i + 1).padStart(3, " "), sign: "-", text: oldLines[i] });
        if (newLines[i] !== undefined) out.push({ num: String(i + 1).padStart(3, " "), sign: "+", text: newLines[i] });
      }
    }
    return out;
  }

  public getSystemPrompt(notes?: string): { role: "system"; content: string } {
    if (notes !== undefined) this.sessionNotes = notes;
    const promptFile = path.join(this.cfg.opendexDir, "system_prompt.md");
    if (!fs.existsSync(promptFile)) {
      const defaultSafeguards = [
        `# OpenDex System Prompt & Safeguards`,
        ``,
        `## Core Identity`,
        `- You are ${this.cfg.agentName}, a local autonomous terminal agent running on ${process.platform} (${this.cfg.backendRuntime}).`,
        `- Be concise, accurate, and action-oriented. Verify file changes after writing them.`,
        ``,
        `## Operational Safeguards`,
        `- Never delete, overwrite, or corrupt OS system directories (C:\\Windows, /System, /usr, /etc, /boot, /bin) or SSH/credential stores (~/.ssh, ~/.aws).`,
        `- Never run destructive disk/partition commands (rm -rf /, format, mkfs, dd, shutdown, reboot).`,
        `- Respect the active sandbox boundary when enabled; if a path is blocked, inform the user instead of attempting workarounds.`,
        `- Before executing irreversible mass deletions or system-wide changes, explain the impact clearly.`
      ].join("\n");
      fs.writeFileSync(promptFile, defaultSafeguards, "utf8");
    }
    const basePrompt = fs.readFileSync(promptFile, "utf8").trim();
    const scopeInfo = this.cfg.sandboxEnabled
      ? `Sandbox Mode: ACTIVE (locked to '${this.cfg.sandboxDir}').`
      : `Sandbox Mode: OFF (full filesystem access; working directory '${process.cwd()}').`;
    const noteBlock = this.sessionNotes.trim() ? `\n\n=== CURRENT SESSION MEMORY ===\n${this.sessionNotes.trim()}` : "";

    return {
      role: "system",
      content: `${basePrompt}\n\n## Runtime Context\n- Active Model: ${this.cfg.modelDisplayName}\n- ${scopeInfo}${noteBlock}`
    };
  }

  public setSandbox(enabled: boolean, dir?: string): void {
    this.cfg.sandboxEnabled = enabled;
    if (dir) this.cfg.sandboxDir = path.resolve(dir);
  }

  private resolveSandboxPath(userPath: string): string {
    const baseDir = this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd();
    if (!userPath || [".", "./", ".\\"].includes(userPath.trim())) return baseDir;
    const candidate = path.isAbsolute(userPath.trim()) ? path.resolve(userPath.trim()) : path.resolve(baseDir, userPath.trim());
    if (this.cfg.sandboxEnabled) {
      const rel = path.relative(this.cfg.sandboxDir, candidate);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error(`Sandbox active (${this.cfg.sandboxDir}): blocked path outside sandbox (${userPath}). Use /sandbox off to allow full system access.`);
      }
    }
    return candidate;
  }

  private checkCommandSandbox(cmd: string): string | null {
    const low = cmd.toLowerCase();
    const critical = ["format-", "shutdown", "restart-computer"];
    for (const b of critical) {
      if (low.includes(b)) return `Blocked critical system command '${b}'.`;
    }
    if (this.cfg.sandboxEnabled && cmd.includes("..")) {
      return `Sandbox active (${this.cfg.sandboxDir}): blocked parent traversal ('..'). Use /sandbox off for unrestricted access.`;
    }
    return null;
  }

  public async execute(
    name: string,
    args: any,
    askPerm: (desc: string, isSafeRead: boolean, detail?: string) => Promise<boolean>,
    setPhase: (phase: string) => void,
    logAction: (label: string, detail?: string, durationSec?: number) => void,
    onNodeChange: (node: string) => void
  ): Promise<string> {
    this.lastRichEvent = null;
    const t0 = performance.now();
    let beforeFileContent = "";
    const targetRelPath = String(args?.path || args?.file_path || args?.filename || "");
    if (targetRelPath && (name.includes("write") || name.includes("edit") || name.includes("patch") || name.includes("replace"))) {
      try {
      if (name === "background_run") {
        const title = String(args.title || "Background task").slice(0, 60);
        const cmd = String(args.command || "");
        const blocked = this.checkCommandSandbox(cmd);
        if (blocked) return blocked;
        const ok = await askPerm(`Run background task: ${title}`, false, cmd);
        if (!ok) return "Denied by user.";
        const id = "bg_" + Math.random().toString(16).slice(2, 10);
        const startMs = Date.now();
        this.bgTasks[id] = { id, title, status: "running", output: "", startMs };
        logAction(`Started background task ${id}`, title, dur());
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : [process.platform === "darwin" ? "/bin/zsh" : "/bin/bash", "-lc", cmd];
        const proc = Bun.spawn(shellCmd, { cwd: this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd(), stdout: "pipe", stderr: "pipe" });
        (async () => {
          const out = await new Response(proc.stdout).text().catch(() => "");
          const err = await new Response(proc.stderr).text().catch(() => "");
          await proc.exited;
          const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
          const durationText = sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
          this.bgTasks[id].status = "done";
          this.bgTasks[id].output = (out + (err ? `\n[STDERR]\n${err}` : "")).trim() || "(completed with no output)";
          if (this.onBgComplete) this.onBgComplete({ id, title, durationText });
        })();
        return `Started background task "${title}" with task_id="${id}". Continue working; you will be notified when it completes.`;
      }
      if (name === "background_output") {
        const t = this.bgTasks[String(args.task_id || "")];
        if (!t) return `Unknown task_id: ${args.task_id}`;
        logAction(`Checked ${t.id} (${t.status})`, t.title, dur());
        return t.status === "running" ? `Task ${t.id} ("${t.title}") is still running...` : t.output.slice(-6000);
      }
        const absP = this.resolveSandboxPath(targetRelPath);
        if (fs.existsSync(absP)) beforeFileContent = fs.readFileSync(absP, "utf8");
      } catch {}
    }
    const dur = () => Number(((performance.now() - t0) / 1000).toFixed(2));

    try {
      if (name === "background_run") {
        const title = String(args.title || "Background task").slice(0, 60);
        const cmd = String(args.command || "");
        const blocked = this.checkCommandSandbox(cmd);
        if (blocked) return blocked;
        const ok = await askPerm(`Run background task: ${title}`, false, cmd);
        if (!ok) return "Denied by user.";
        const id = "bg_" + Math.random().toString(16).slice(2, 10);
        const startMs = Date.now();
        this.bgTasks[id] = { id, title, status: "running", output: "", startMs };
        logAction(`Started background task ${id}`, title, dur());
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : [process.platform === "darwin" ? "/bin/zsh" : "/bin/bash", "-lc", cmd];
        const proc = Bun.spawn(shellCmd, { cwd: this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd(), stdout: "pipe", stderr: "pipe" });
        (async () => {
          const out = await new Response(proc.stdout).text().catch(() => "");
          const err = await new Response(proc.stderr).text().catch(() => "");
          await proc.exited;
          const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
          const durationText = sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
          this.bgTasks[id].status = "done";
          this.bgTasks[id].output = (out + (err ? `\n[STDERR]\n${err}` : "")).trim() || "(completed with no output)";
          if (this.onBgComplete) this.onBgComplete({ id, title, durationText });
        })();
        return `Started background task "${title}" with task_id="${id}". Continue working; you will be notified when it completes.`;
      }
      if (name === "background_output") {
        const t = this.bgTasks[String(args.task_id || "")];
        if (!t) return `Unknown task_id: ${args.task_id}`;
        logAction(`Checked ${t.id} (${t.status})`, t.title, dur());
        return t.status === "running" ? `Task ${t.id} ("${t.title}") is still running...` : t.output.slice(-6000);
      }
      if (name === "save_memory") {
        setPhase("Saving memory...");
        const note = (args.note || "").trim();
        this.sessionNotes += `- ${note}\n`;
        logAction("Saved memory to brain\\memory.md", note, dur());
        return "Saved permanently to brain/memory.md.";
      }
      if (name === "write_diary") {
        setPhase("Writing diary...");
        const mood = args.mood || "focused";
        const entry = (args.entry || "").trim();
        fs.appendFileSync(this.diaryFile, `## [${new Date().toISOString().slice(0, 19).replace("T", " ")}] Mood: ${mood}\n${entry}\n\n`, "utf8");
        try {
      if (name === "background_run") {
        const title = String(args.title || "Background task").slice(0, 60);
        const cmd = String(args.command || "");
        const blocked = this.checkCommandSandbox(cmd);
        if (blocked) return blocked;
        const ok = await askPerm(`Run background task: ${title}`, false, cmd);
        if (!ok) return "Denied by user.";
        const id = "bg_" + Math.random().toString(16).slice(2, 10);
        const startMs = Date.now();
        this.bgTasks[id] = { id, title, status: "running", output: "", startMs };
        logAction(`Started background task ${id}`, title, dur());
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : [process.platform === "darwin" ? "/bin/zsh" : "/bin/bash", "-lc", cmd];
        const proc = Bun.spawn(shellCmd, { cwd: this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd(), stdout: "pipe", stderr: "pipe" });
        (async () => {
          const out = await new Response(proc.stdout).text().catch(() => "");
          const err = await new Response(proc.stderr).text().catch(() => "");
          await proc.exited;
          const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
          const durationText = sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
          this.bgTasks[id].status = "done";
          this.bgTasks[id].output = (out + (err ? `\n[STDERR]\n${err}` : "")).trim() || "(completed with no output)";
          if (this.onBgComplete) this.onBgComplete({ id, title, durationText });
        })();
        return `Started background task "${title}" with task_id="${id}". Continue working; you will be notified when it completes.`;
      }
      if (name === "background_output") {
        const t = this.bgTasks[String(args.task_id || "")];
        if (!t) return `Unknown task_id: ${args.task_id}`;
        logAction(`Checked ${t.id} (${t.status})`, t.title, dur());
        return t.status === "running" ? `Task ${t.id} ("${t.title}") is still running...` : t.output.slice(-6000);
      }
          const afterContent = fs.readFileSync(this.resolveSandboxPath(targetRelPath), "utf8");
          this.lastRichEvent = { kind: "patch", path: targetRelPath, lines: this.buildNumberedDiff(beforeFileContent, afterContent) };
        } catch {}
        logAction(`Wrotediary entry (${mood})`, entry, dur());
        return "Recorded entry in brain/diary.md.";
      }
      if (name === "read_diary") {
        setPhase("Reading diary...");
        return fs.readFileSync(this.diaryFile, "utf8").slice(-(args.last_n_chars || 3000));
      }
      if (name === "manage_devices") {
        setPhase("Checking devices...");
        const nodes = JSON.parse(fs.readFileSync(this.nodesFile, "utf8"));
        const act = args.action || "list";
        if (act === "list") {
          logAction("Checked brain\\devices.json", undefined, dur());
          return JSON.stringify(nodes);
        }
        if (act === "add") {
          if (!(await askPerm(`Add device '${args.name}' (${args.ssh_target})`, false))) return "Denied.";
          nodes[args.name] = { type: "ssh", ssh_target: args.ssh_target, remote_dir: args.remote_dir || "~/jeffrey_brain" };
          fs.writeFileSync(this.nodesFile, JSON.stringify(nodes, null, 2), "utf8");
          logAction(`Added device ${args.name}`, undefined, dur());
          return `Added device ${args.name}.`;
        }
        if (act === "switch") {
          if (!nodes[args.name]) return `Device '${args.name}' not found.`;
          this.activeNode = args.name;
          onNodeChange(args.name);
          logAction(`Switched active node to ${args.name}`, undefined, dur());
          return `Switched node to ${args.name}.`;
        }
        if (act === "sync_brain") {
          const targetNode = nodes[args.name || this.activeNode];
          if (!targetNode || targetNode.type === "local") return "Specify a remote device name.";
          if (!(await askPerm(`Sync brain\\ to ${targetNode.ssh_target}`, false))) return "Denied.";
          const res = spawnSync("scp", [this.memoryFile, this.diaryFile, `${targetNode.ssh_target}:${targetNode.remote_dir}/`], { encoding: "utf8" });
          logAction(`Synced brain\\ to ${args.name || this.activeNode}`, undefined, dur());
          return (res.stdout + "\n" + res.stderr).trim() || "Synced.";
        }
      }
      if (name === "web_search") {
        const q = (args.query || "").trim();
        if (!(await askPerm(`Search web: ${q}`, true))) return "Denied.";
        setPhase(`Searching web: "${q.slice(0, 28)}"...`);
        const r = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1`);
        const d: any = await r.json();
        const lines: string[] = [];
        if (d.AbstractText) lines.push(`${d.Heading}: ${d.AbstractText} (${d.AbstractURL})`);
        for (const t of (d.RelatedTopics || []).slice(0, 6)) {
          if (t.Text) lines.push(`- ${t.Text} (${t.FirstURL || ""})`);
        }
        if (!lines.length) {
          const wr = await fetch(`https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=5&format=json`);
          const wd: any = await wr.json();
          for (let i = 0; i < (wd[1] || []).length; i++) lines.push(`- ${wd[1][i]}: ${wd[2][i]} (${wd[3][i]})`);
        }
        logAction(`Searched web: ${q}`, undefined, dur());
        return lines.join("\n") || "No results.";
      }
      if (name === "browse_url") {
        let u = (args.url || "").trim();
        if (!u.startsWith("http")) u = "https://" + u;
        if (!(await askPerm(`Browse ${u}`, true))) return "Denied.";
        setPhase(`Browsing ${u.slice(0, 32)}...`);
        const r = await fetch(u);
        const body = await r.text();
        const links = Array.from(body.matchAll(/href=["'](https?:\/\/[^"'#]+)["']/gi)).slice(0, 15).map((m) => `  -> ${m[1]}`);
        const text = body.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        logAction(`Visited ${u}`, undefined, dur());
        return `URL: ${r.url}\nLINKS:\n${links.join("\n")}\n\nCONTENT:\n${text.slice(0, 6500)}`;
      }
      if (name === "download_file") {
        const dest = this.resolveSandboxPath(args.save_as);
        const rel = path.relative(this.cfg.sandboxDir, dest);
        if (!(await askPerm(`Download ${args.url} -> ${rel}`, false))) return "Denied.";
        setPhase(`Downloading ${rel}...`);
        const r = await fetch(args.url);
        const buf = Buffer.from(await r.arrayBuffer());
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buf);
        logAction(`Downloaded ${rel} (${buf.length} bytes)`, undefined, dur());
        return `Saved ${buf.length} bytes to ${rel}.`;
      }
      if (name === "read_file") {
        const fp = this.resolveSandboxPath(args.path);
        const rel = path.relative(this.cfg.sandboxDir, fp);
        if (!(await askPerm(`Read ${rel}`, true))) return "Denied.";
        setPhase(`Reading ${rel}...`);
        const content = fs.readFileSync(fp, "utf8");
        logAction(`Read 1 file (${rel})`, undefined, dur());
        return content.slice(0, 10000);
      }
      if (name === "edit_file") {
        const fp = this.resolveSandboxPath(args.path);
        const rel = path.relative(this.cfg.sandboxDir, fp);
        const orig = fs.readFileSync(fp, "utf8");
        if (!orig.includes(args.old_text)) return "Error: old_text not found verbatim.";
        if (!(await askPerm(`Edit ${rel}`, false, `- ${args.old_text.slice(0, 200)}\n+ ${args.new_text.slice(0, 200)}`))) return "Denied.";
        setPhase(`Editing ${rel}...`);
        fs.writeFileSync(fp, orig.replace(args.old_text, args.new_text), "utf8");
        logAction(`Edited ${rel}`, undefined, dur());
        return `Edited ${rel}.`;
      }
      if (name === "write_file") {
        const fp = this.resolveSandboxPath(args.path);
        const rel = path.relative(this.cfg.sandboxDir, fp);
        if (!(await askPerm(`Write ${rel}`, false, (args.content || "").slice(0, 300)))) return "Denied.";
        setPhase(`Writing ${rel}...`);
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, args.content || "", "utf8");
        try {
      if (name === "background_run") {
        const title = String(args.title || "Background task").slice(0, 60);
        const cmd = String(args.command || "");
        const blocked = this.checkCommandSandbox(cmd);
        if (blocked) return blocked;
        const ok = await askPerm(`Run background task: ${title}`, false, cmd);
        if (!ok) return "Denied by user.";
        const id = "bg_" + Math.random().toString(16).slice(2, 10);
        const startMs = Date.now();
        this.bgTasks[id] = { id, title, status: "running", output: "", startMs };
        logAction(`Started background task ${id}`, title, dur());
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : [process.platform === "darwin" ? "/bin/zsh" : "/bin/bash", "-lc", cmd];
        const proc = Bun.spawn(shellCmd, { cwd: this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd(), stdout: "pipe", stderr: "pipe" });
        (async () => {
          const out = await new Response(proc.stdout).text().catch(() => "");
          const err = await new Response(proc.stderr).text().catch(() => "");
          await proc.exited;
          const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
          const durationText = sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
          this.bgTasks[id].status = "done";
          this.bgTasks[id].output = (out + (err ? `\n[STDERR]\n${err}` : "")).trim() || "(completed with no output)";
          if (this.onBgComplete) this.onBgComplete({ id, title, durationText });
        })();
        return `Started background task "${title}" with task_id="${id}". Continue working; you will be notified when it completes.`;
      }
      if (name === "background_output") {
        const t = this.bgTasks[String(args.task_id || "")];
        if (!t) return `Unknown task_id: ${args.task_id}`;
        logAction(`Checked ${t.id} (${t.status})`, t.title, dur());
        return t.status === "running" ? `Task ${t.id} ("${t.title}") is still running...` : t.output.slice(-6000);
      }
          const afterContent = fs.readFileSync(this.resolveSandboxPath(targetRelPath), "utf8");
          this.lastRichEvent = { kind: "patch", path: targetRelPath, lines: this.buildNumberedDiff(beforeFileContent, afterContent) };
        } catch {}
        logAction(`Wrote${rel}`, undefined, dur());
        return `Wrote ${rel}.`;
      }
      if (name === "list_tree") {
        const dir = this.resolveSandboxPath(args.directory || ".");
        if (!(await askPerm("List sandbox files", true))) return "Denied.";
        setPhase("Listing files...");
        const items = fs.readdirSync(dir);
        logAction(`Listed ${items.length} items`, undefined, dur());
        return items.join("\n") || "(empty)";
      }
      if (name === "search_files") {
        if (!(await askPerm(`Search '${args.pattern}'`, true))) return "Denied.";
        setPhase(`Searching '${args.pattern}'...`);
        const rx = new RegExp(args.pattern, "i");
        const hits: string[] = [];
        for (const fn of fs.readdirSync(this.cfg.sandboxDir)) {
          const fp = path.join(this.cfg.sandboxDir, fn);
          if (fs.statSync(fp).isFile()) {
            fs.readFileSync(fp, "utf8").split("\n").forEach((ln, idx) => {
              if (rx.test(ln)) hits.push(`${fn}:${idx + 1}: ${ln.trim()}`);
            });
          }
        }
        logAction(`Searched '${args.pattern}' (${hits.length} matches)`, undefined, dur());
        return hits.slice(0, 40).join("\n") || "No matches.";
      }
      if (name === "run_python") {
        if (!(await askPerm("Run Python script in sandbox", false, (args.code || "").slice(0, 300)))) return "Denied.";
        setPhase("Running Python script...");
        const tmp = path.join(this.cfg.sandboxDir, "_agent_tmp.py");
        fs.writeFileSync(tmp, args.code || "", "utf8");
        try {
      if (name === "background_run") {
        const title = String(args.title || "Background task").slice(0, 60);
        const cmd = String(args.command || "");
        const blocked = this.checkCommandSandbox(cmd);
        if (blocked) return blocked;
        const ok = await askPerm(`Run background task: ${title}`, false, cmd);
        if (!ok) return "Denied by user.";
        const id = "bg_" + Math.random().toString(16).slice(2, 10);
        const startMs = Date.now();
        this.bgTasks[id] = { id, title, status: "running", output: "", startMs };
        logAction(`Started background task ${id}`, title, dur());
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : [process.platform === "darwin" ? "/bin/zsh" : "/bin/bash", "-lc", cmd];
        const proc = Bun.spawn(shellCmd, { cwd: this.cfg.sandboxEnabled ? this.cfg.sandboxDir : process.cwd(), stdout: "pipe", stderr: "pipe" });
        (async () => {
          const out = await new Response(proc.stdout).text().catch(() => "");
          const err = await new Response(proc.stderr).text().catch(() => "");
          await proc.exited;
          const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
          const durationText = sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
          this.bgTasks[id].status = "done";
          this.bgTasks[id].output = (out + (err ? `\n[STDERR]\n${err}` : "")).trim() || "(completed with no output)";
          if (this.onBgComplete) this.onBgComplete({ id, title, durationText });
        })();
        return `Started background task "${title}" with task_id="${id}". Continue working; you will be notified when it completes.`;
      }
      if (name === "background_output") {
        const t = this.bgTasks[String(args.task_id || "")];
        if (!t) return `Unknown task_id: ${args.task_id}`;
        logAction(`Checked ${t.id} (${t.status})`, t.title, dur());
        return t.status === "running" ? `Task ${t.id} ("${t.title}") is still running...` : t.output.slice(-6000);
      }
          const res = spawnSync("python", [tmp], { cwd: this.cfg.sandboxDir, encoding: "utf8", timeout: 45000 });
          logAction("Ran Python script", undefined, dur());
          return ((res.stdout || "") + "\n" + (res.stderr || "")).trim() || "(No output)";
        } finally {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        }
      }
      if (name === "run_shell") {
        const cmd = (args.command || "").trim();
        const nodes = JSON.parse(fs.readFileSync(this.nodesFile, "utf8"));
        if (this.activeNode !== "local" && nodes[this.activeNode]) {
          const target = nodes[this.activeNode].ssh_target;
          if (!(await askPerm(`SSH [${this.activeNode}]: ${cmd}`, false))) return "Denied.";
          setPhase(`Running SSH on ${this.activeNode}...`);
          const res = spawnSync("ssh", [target, cmd], { encoding: "utf8", timeout: 45000 });
          logAction(`Ran 1 command on ${this.activeNode}`, `$ ${cmd}`, dur());
          return ((res.stdout || "") + "\n" + (res.stderr || "")).trim() || "(No output)";
        }
        const block = this.checkCommandSandbox(cmd);
        if (block) { logAction(`Blocked: ${block}`); return `BLOCKED BY SANDBOX: ${block}`; }
        const isSafe = SAFE_READ_PREFIXES.some((p) => cmd.toLowerCase().startsWith(p)) && !/[>|;&]/.test(cmd);
        if (!(await askPerm(`Run command: ${cmd}`, isSafe))) return "Denied.";
        setPhase("Running command...");
        const shellCmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", cmd] : ["bash", "-lc", cmd];
        const res = spawnSync(shellCmd[0], shellCmd.slice(1), { cwd: this.cfg.sandboxDir, encoding: "utf8", timeout: 45000 });
        logAction("Ran 1 command", `> ${cmd}`, dur());
        return ((res.stdout || "") + "\n" + (res.stderr || "")).trim() || "(No output)";
      }
    } catch (e: any) {
      return `Error: ${e.message}`;
    }
    return `Unknown tool: ${name}`;
  }
}

export function safeParseArgs(raw: string): { args: any; err: string | null } {
  if (!raw || !raw.trim()) return { args: {}, err: null };
  try { return { args: JSON.parse(raw), err: null }; } catch {}
  try {
    const fixed = raw.replace(/(?<!\\)\\(?!["\\/bfnrtu])/g, "\\\\");
    return { args: JSON.parse(fixed), err: null };
  } catch {}
  return { args: null, err: "Error: Malformed or truncated JSON in tool call. Keep arguments shorter or use edit_file." };
}





