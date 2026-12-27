import { SESSIONS_DIR } from "./config";
import fs from "fs";
import path from "path";

export interface SavedSession {
  id: string;
  title: string;
  updatedAt: string;
  notes: string;
  messages: any[];
  feed: any[];
}

export class SessionManager {
  private sessionsDir: string;
  constructor(_baseDir?: string) {
    this.sessionsDir = SESSIONS_DIR;
    if (!fs.existsSync(this.sessionsDir)) fs.mkdirSync(this.sessionsDir, { recursive: true });
  }
  saveSession(id: string, title: string, messages: any[], feed: any[], notes = ""): SavedSession {
    const cleanTitle = (title || "New session").replace(/[\r\n]+/g, " ").slice(0, 48);
    const data: SavedSession = { id, title: cleanTitle, updatedAt: new Date().toISOString(), notes, messages, feed };
    fs.writeFileSync(path.join(this.sessionsDir, `${id}.json`), JSON.stringify(data, null, 2), "utf-8");
    return data;
  }
  listSessions(): SavedSession[] {
    if (!fs.existsSync(this.sessionsDir)) return [];
    return fs.readdirSync(this.sessionsDir).filter((f) => f.endsWith(".json")).map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(this.sessionsDir, f), "utf-8")); } catch { return null; }
    }).filter(Boolean).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  }
  deleteSession(id: string): void { const fp = path.join(this.sessionsDir, `${id}.json`); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
  async compactMessages(messages: any[], baseUrl: string, modelName: string, signal?: AbortSignal) {
    if (messages.length <= 4) return { compacted: messages, summary: "Session context is already compact." };
    const sys = messages[0], recent = messages.slice(-3), older = messages.slice(1, -3);
    const transcript = older.map((m) => `[${(m.role || "").toUpperCase()}]: ${(typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")).slice(0, 1200)}`).join("\n\n");
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ model: modelName, stream: false, max_tokens: 600, temperature: 0.3, messages: [{ role: "system", content: "Summarize this session's key findings, file edits, URLs, and goals concisely." }, { role: "user", content: transcript }] })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data: any = await resp.json();
    const summary = (data.choices?.[0]?.message?.content || "").trim();
    return { compacted: [sys, { role: "user", content: `[COMPACTED SESSION CONTEXT]\n${summary}` }, ...recent], summary };
  }
}


