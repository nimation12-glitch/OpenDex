import React, { useState } from "react";
import { useKeyboard } from "@opentui/react";
import { SavedSession } from "./session_manager";
import { getTheme } from "./theme";

interface SessionModalProps {
  sessions: SavedSession[];
  activeId: string;
  onSelect: (s: SavedSession) => void;
  onDelete: (id: string) => void;
  onNewSession: () => void;
  onClose: () => void;
}

export function SessionSwitcherModal({ sessions, activeId, onSelect, onDelete, onNewSession, onClose }: SessionModalProps) {
  const t = getTheme();
  const [query, setQuery] = useState("");
  const [selIdx, setSelIdx] = useState(0);

  const filtered = sessions.filter((s) => (s.title || "").toLowerCase().includes(query.toLowerCase()));
  const totalItems = filtered.length + 1;

  useKeyboard((key) => {
    if (key.name === "escape") { onClose(); return; }
    if (key.name === "down") { setSelIdx((i) => Math.min(totalItems - 1, i + 1)); return; }
    if (key.name === "up") { setSelIdx((i) => Math.max(0, i - 1)); return; }
    if ((key.name === "delete" || (key.ctrl && key.name === "d")) && selIdx > 0 && filtered[selIdx - 1]) {
      onDelete(filtered[selIdx - 1].id);
      setSelIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "return") {
      if (selIdx === 0) { onClose(); onNewSession(); }
      else if (filtered[selIdx - 1]) { const target = filtered[selIdx - 1]; onClose(); onSelect(target); }
    }
  });

  return (
    <box position="absolute" top={2} left={8} right={8} bottom={5} backgroundColor={t.modal} border borderStyle="rounded" borderColor={t.border} padding={1} paddingLeft={2} paddingRight={2} flexDirection="column" zIndex={70}>
      <box height={1} flexDirection="row" justifyContent="space-between" marginBottom={1}>
        <text fg={t.focus}><b>Sessions</b> <span fg={t.textMute}>(Del / Ctrl+D to delete)</span></text>
        <text fg={t.textMute}>esc</text>
      </box>
      <box height={1} marginBottom={1}>
        <input focused flexGrow={1} placeholder="Search sessions" onInput={(v: string) => { setQuery(v); setSelIdx(0); }} />
      </box>
      <scrollbox flexGrow={1}>
        <box height={1} paddingLeft={1} paddingRight={1} backgroundColor={selIdx === 0 ? "#1e3a5f" : t.modal} flexDirection="row" justifyContent="space-between" onMouseDown={() => { onClose(); onNewSession(); }}>
          <text fg={selIdx === 0 ? "#86efac" : "#4ade80"}><b>+ New session</b></text>
          <text fg={selIdx === 0 ? "#93c5fd" : t.textMute}>ctrl+n</text>
        </box>
        {filtered.map((s, i) => {
          const active = selIdx === i + 1;
          return (
            <box key={s.id} height={1} paddingLeft={1} paddingRight={1} backgroundColor={active ? "#1e3a5f" : t.modal} flexDirection="row" justifyContent="space-between">
              <box flexGrow={1} onMouseDown={() => { onClose(); onSelect(s); }}>
                <text fg={active ? t.focus : t.text}>{active ? <b>{s.title}</b> : s.title}{s.id === activeId ? " (current)" : ""}</text>
              </box>
              <box flexDirection="row">
                <text fg={active ? "#93c5fd" : t.textMute}>{(s.updatedAt || "").slice(0, 16).replace("T", " ")}  </text>
                <box onMouseDown={() => onDelete(s.id)}><text fg={active ? "#fecaca" : "#f87171"}><b>[×]</b></text></box>
              </box>
            </box>
          );
        })}
      </scrollbox>
    </box>
  );
}
