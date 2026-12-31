import React, { useState } from "react";
import { useKeyboard } from "@opentui/react";

export interface FindMatch {
  entryId: string;
  kind: "user" | "queued" | "thought" | "prose" | "action_group" | "patch_card" | "cmd_card";
  before: string;
  hit: string;
  after: string;
}

interface FindModalProps {
  onSearch: (query: string) => FindMatch[];
  onSelect: (entryId: string) => void;
  onClose: () => void;
}

const KIND_GLYPH: Record<FindMatch["kind"], string> = {
  user: "you",
  queued: "queue",
  thought: "think",
  prose: "reply",
  action_group: "tool",
  patch_card: "patch",
  cmd_card: "cmd"
};

export function FindModal({ onSearch, onSelect, onClose }: FindModalProps) {
  const [query, setQuery] = useState("");
  const [selIdx, setSelIdx] = useState(0);
  const matches = onSearch(query);
  const sel = matches[Math.min(selIdx, Math.max(0, matches.length - 1))];

  useKeyboard((key) => {
    if (key.name === "escape") { onClose(); return; }
    if (key.name === "down") { setSelIdx((i) => Math.min(Math.max(0, matches.length - 1), i + 1)); return; }
    if (key.name === "up") { setSelIdx((i) => Math.max(0, i - 1)); return; }
    if (key.name === "return") { if (sel) { onClose(); onSelect(sel.entryId); } }
  });

  return (
    <box position="absolute" top={2} left={8} right={8} bottom={5} backgroundColor="#18181b" border borderStyle="rounded" borderColor="#27272a" padding={1} paddingLeft={2} paddingRight={2} flexDirection="column" zIndex={70}>
      <box height={1} flexDirection="row" justifyContent="space-between" marginBottom={1}>
        <text fg="#f4f4f5"><b>Find in feed</b> <span fg="#71717a">{query.trim() ? (matches.length > 0 ? `${matches.length} match${matches.length === 1 ? "" : "es"}` : "no matches") : "output included"}</span></text>
        <text fg="#71717a">esc · enter jumps to entry</text>
      </box>
      <box height={1} marginBottom={1}>
        <input focused flexGrow={1} placeholder="Search messages, tool output, patches..." onInput={(v: string) => { setQuery(v); setSelIdx(0); }} />
      </box>
      <scrollbox flexGrow={1}>
        {matches.length === 0 ? (
          <box height={1}><text fg="#71717a">{query.trim() ? "No matches in this feed." : "Type to search across the whole feed."}</text></box>
        ) : matches.map((m, i) => {
          const active = i === selIdx;
          return (
            <box key={`${m.entryId}-${i}`} height={1} paddingLeft={1} paddingRight={1} backgroundColor={active ? "#1e3a5f" : "#18181b"} flexDirection="row" onMouseDown={() => { onClose(); onSelect(m.entryId); }}>
              <box width={7} flexShrink={0}><text fg={active ? "#93c5fd" : "#71717a"}>{KIND_GLYPH[m.kind]}</text></box>
              <text fg={active ? "#f4f4f5" : "#e4e4e7"}>{m.before}<span fg="#93c5fd"><b>{m.hit}</b></span>{m.after}</text>
            </box>
          );
        })}
      </scrollbox>
    </box>
  );
}
