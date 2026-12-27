import React, { useState } from "react";
import { useKeyboard } from "@opentui/react";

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
      backgroundColor="#18181b"
      border
      borderStyle="rounded"
      borderColor="#27272a"
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
      flexDirection="column"
      zIndex={70}
    >
      <box height={1} flexDirection="row" justifyContent="space-between" marginBottom={1}>
        <text fg="#f4f4f5"><b>Commands</b></text>
        <text fg="#71717a">esc</text>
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
                    backgroundColor={active ? "#f4a261" : "#18181b"}
                    flexDirection="row"
                    justifyContent="space-between"
                    onMouseDown={() => { onClose(); cmd.action(); }}
                  >
                    <text fg={active ? "#111113" : "#e4e4e7"}>{active ? <b>{cmd.label}</b> : cmd.label}</text>
                    <text fg={active ? "#111113" : "#71717a"}>{cmd.shortcut || ""}</text>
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
