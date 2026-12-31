import React, { useState } from "react";
import { useKeyboard } from "@opentui/react";
import { type ModelProfile } from "./config";
import { getTheme } from "./theme";

interface ModelModalProps {
  profiles: ModelProfile[];
  activeId: string;
  onSelect: (m: ModelProfile) => void;
  onAddNew: () => void;
  onClose: () => void;
}

export function ModelSwitcherModal({ profiles, activeId, onSelect, onAddNew, onClose }: ModelModalProps) {
  const t = getTheme();
  const [query, setQuery] = useState("");
  const [selIdx, setSelIdx] = useState(0);

  const filtered = profiles.filter((m) => (m.name || "").toLowerCase().includes(query.toLowerCase()));
  const totalItems = filtered.length + 1;

  useKeyboard((key) => {
    if (key.name === "escape") { onClose(); return; }
    if (key.name === "down") { setSelIdx((i) => Math.min(totalItems - 1, i + 1)); return; }
    if (key.name === "up") { setSelIdx((i) => Math.max(0, i - 1)); return; }
    if (key.name === "return") {
      if (selIdx === 0) { onClose(); onAddNew(); }
      else if (filtered[selIdx - 1]) { const target = filtered[selIdx - 1]; onClose(); onSelect(target); }
    }
  });

  return (
    <box position="absolute" top={2} left={8} right={8} bottom={5} backgroundColor={t.modal} border borderStyle="rounded" borderColor={t.border} padding={1} paddingLeft={2} paddingRight={2} flexDirection="column" zIndex={70}>
      <box height={1} flexDirection="row" justifyContent="space-between" marginBottom={1}>
        <text fg={t.focus}><b>Models</b> <span fg={t.textMute}>(switch restarts the server in place)</span></text>
        <text fg={t.textMute}>esc</text>
      </box>
      <box height={1} marginBottom={1}>
        <input focused flexGrow={1} placeholder="Search models" onInput={(v: string) => { setQuery(v); setSelIdx(0); }} />
      </box>
      <scrollbox flexGrow={1}>
        <box height={1} paddingLeft={1} paddingRight={1} backgroundColor={selIdx === 0 ? "#1e3a5f" : t.modal} flexDirection="row" justifyContent="space-between" onMouseDown={() => { onClose(); onAddNew(); }}>
          <text fg={selIdx === 0 ? "#86efac" : "#4ade80"}><b>+ Add new model (setup wizard)</b></text>
          <text fg={selIdx === 0 ? "#93c5fd" : t.textMute}>ctrl+o</text>
        </box>
        {filtered.map((m, i) => {
          const active = selIdx === i + 1;
          const ctx = m.contextSize >= 1000 ? `${Math.round(m.contextSize / 1000)}k` : String(m.contextSize);
          return (
            <box key={m.id} height={1} paddingLeft={1} paddingRight={1} backgroundColor={active ? "#1e3a5f" : t.modal} flexDirection="row" justifyContent="space-between" onMouseDown={() => { onClose(); onSelect(m); }}>
              <text fg={active ? t.focus : t.text}>{active ? <b>{m.name}</b> : m.name}{m.id === activeId ? " (current)" : ""}</text>
              <text fg={active ? "#93c5fd" : t.textMute}>{m.backendRuntime} · {ctx}</text>
            </box>
          );
        })}
        {filtered.length === 0 && <box height={1}><text fg={t.textMute}>No matching models.</text></box>}
      </scrollbox>
    </box>
  );
}
