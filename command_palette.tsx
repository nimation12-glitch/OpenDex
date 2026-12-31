import React, { useState } from "react";
import { useKeyboard } from "@opentui/react";
import { getTheme } from "./theme";

export interface PaletteCommand {
  id: string;
  section: "Suggested" | "Session";
  label: string;
  shortcut?: string;
  action: () => void;
}

interface PaletteProps {
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPaletteModal({ commands, onClose }: PaletteProps) {
  const t = getTheme();
  const [query, setQuery] = useState("");
  const [selIdx, setSelIdx] = useState(0);

  const filtered = commands.filter((c) =>
    c.label.toLowerCase().includes(query.toLowerCase()) ||
    c.section.toLowerCase().includes(query.toLowerCase())
  );

  useKeyboard((key) => {
    if (key.name === "escape") { onClose(); return; }
    if (key.name === "down") { setSelIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1)); return; }
    if (key.name === "up") { setSelIdx((i) => Math.max(0, i - 1)); return; }
    if (key.name === "return" && filtered[selIdx]) {
      const fn = filtered[selIdx].action;
      onClose();
      fn();
    }
  });

  const sections: ("Suggested" | "Session")[] = ["Suggested", "Session"];
  let flatCounter = -1;

  return (
    <box
      position="absolute"
      top={2}
      left={8}
      right={8}
      bottom={5}
      backgroundColor={t.modal}
      border
      borderStyle="rounded"
      borderColor={t.border}
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
      flexDirection="column"
      zIndex={70}
    >
      <box height={1} flexDirection="row" justifyContent="space-between" marginBottom={1}>
        <text fg={t.focus}><b>Commands</b></text>
        <text fg={t.textMute}>esc</text>
      </box>
      <box height={1} marginBottom={1}>
        <input focused flexGrow={1} placeholder="Search" onInput={(v: string) => { setQuery(v); setSelIdx(0); }} />
      </box>
      <scrollbox flexGrow={1}>
        {sections.map((sec) => {
          const items = filtered.filter((c) => c.section === sec);
          if (items.length === 0) return null;
          return (
            <box key={sec} flexDirection="column" marginTop={1}>
              <text fg="#a5b4fc" paddingLeft={1}><b>{sec}</b></text>
              {items.map((cmd) => {
                flatCounter++;
                const idx = flatCounter;
                const active = idx === selIdx;
                return (
                  <box
                    key={cmd.id}
                    height={1}
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={active ? "#1e3a5f" : t.modal}
                    flexDirection="row"
                    justifyContent="space-between"
                    onMouseDown={() => { onClose(); cmd.action(); }}
                  >
                    <text fg={active ? t.focus : t.text}>{active ? <b>{cmd.label}</b> : cmd.label}</text>
                    <text fg={active ? "#93c5fd" : t.textMute}>{cmd.shortcut || ""}</text>
                  </box>
                );
              })}
            </box>
          );
        })}
      </scrollbox>
    </box>
  );
}
