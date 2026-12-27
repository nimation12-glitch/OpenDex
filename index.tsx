#!/usr/bin/env bun
import React from "react";
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { loadConfig, getCpuModelName } from "./config";
import { runInitialInstallCLI, runModelManagerCLI } from "./cli_setup";
import { UniversalModelServer } from "./server";
import { AgentToolRuntime } from "./tools";
import { JeffreyOpenTUI } from "./ui";

const arg1 = (process.argv[2] || "").toLowerCase();
let cfg = loadConfig();

if (arg1 === "setup" || arg1 === "--setup" || !cfg || !cfg.modelPath) {
  cfg = await runInitialInstallCLI();
} else if (arg1 === "model" || arg1 === "--model") {
  cfg = await runModelManagerCLI();
}

const cpuModel = getCpuModelName();
const renderer = await createCliRenderer({ exitOnCtrlC: false });
const server = new UniversalModelServer(cfg);
const runtime = new AgentToolRuntime(cfg);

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
  <JeffreyOpenTUI
    cfg={cfg}
    cpuModel={cpuModel}
    server={server}
    runtime={runtime}
    onOpenSetup={openModelCLI}
    onQuit={shutdownAll}
  />
);

