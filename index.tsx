#!/usr/bin/env bun
import React from "react";
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { loadConfig } from "./config";
import { setTheme } from "./theme";
import { runInitialInstallCLI, runModelManagerCLI } from "./cli_setup";
import { UniversalModelServer } from "./server";
import { OpenDexTUI } from "./ui";

const arg1 = (process.argv[2] || "").toLowerCase();
let cfg = loadConfig();
setTheme(cfg.theme || "zinc");

if (arg1 === "setup" || arg1 === "--setup" || !cfg || !cfg.modelPath) {
  cfg = await runInitialInstallCLI();
} else if (arg1 === "model" || arg1 === "--model") {
  cfg = await runModelManagerCLI();
}

const renderer = await createCliRenderer({ exitOnCtrlC: false });
const server = new UniversalModelServer(cfg);

function shutdownAll() {
  try { renderer.destroy(); } catch {}
  try { server.stop(); } catch {}
  process.exit(0);
}

async function openModelCLI() {
  try { renderer.destroy(); } catch {}
  try { server.stop(); } catch {}
  await runModelManagerCLI();
  const child = Bun.spawn([process.execPath, "run", import.meta.path], {
    stdio: ["inherit", "inherit", "inherit"]
  });
  await child.exited;
  process.exit(0);
}

process.on("SIGINT", shutdownAll);
process.on("SIGTERM", shutdownAll);
process.on("exit", () => { try { server.stop(); } catch {} });

createRoot(renderer).render(
  <OpenDexTUI
    cfg={cfg}
    server={server}
    onOpenSetup={openModelCLI}
  />
);

