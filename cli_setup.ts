import fs from "node:fs";
import readline from "node:readline/promises";
import path from "node:path";
import os from "node:os";
import { type AppConfig, type ModelProfile, buildDefaultConfig, detectCheckpointFormat, loadConfig, loadModels, saveConfig, saveModelProfile, activateModelProfile } from "./config";
import { probeEnvironment, type HardwareProbe } from "./env_detect";

const C_CYAN = "\x1b[38;2;56;189;248m";
const C_GREEN = "\x1b[38;2;74;222;128m";
const C_AMBER = "\x1b[38;2;250;204;21m";
const C_RED = "\x1b[38;2;248;113;113m";
const C_WHITE = "\x1b[38;2;244;244;245m";
const C_MUTED = "\x1b[38;2;161;161;170m";
const C_RAIL = "\x1b[38;2;82;82;91m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

function printHardwareCard(hw: HardwareProbe, title: string) {
  console.clear();
  console.log(`\n  ${C_CYAN}${BOLD}OPENDEX${RESET}  ${C_MUTED}${title}${RESET}\n`);
  console.log(`  ${C_RAIL} +-- System Hardware & Runtimes --------------------------------------+${RESET}`);
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}  ${C_MUTED}CPU     :${RESET} ${C_WHITE}${hw.cpuName}${RESET} ${C_MUTED}(${hw.physicalCores}P / ${hw.logicalCores}T)${RESET}`);
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}  ${C_MUTED}Memory  :${RESET} ${C_WHITE}${hw.totalRamGb} GB Total${RESET} ${C_MUTED}(${hw.freeRamGb} GB free  rec ctx: ${hw.recommendedContext})${RESET}`);
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}  ${C_MUTED}GPU     :${RESET} ${hw.vramGb > 0 ? C_GREEN : C_WHITE}${hw.gpuName}${RESET} ${C_MUTED}(rec layers: ${hw.recommendedGpuLayers})${RESET}`);
  const llamaTag = hw.hasLlamaServer ? `${C_GREEN} llama.cpp ready${RESET}` : `${C_AMBER} llama-server missing${RESET}`;
  const tfTag = hw.hasTransformers ? `${C_GREEN} transformers ready${RESET}` : `${C_MUTED} transformers not installed${RESET}`;
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}  ${C_MUTED}Engines :${RESET} ${llamaTag}   ${tfTag}`);
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}\n`);
}

async function selectPrompt(title: string, options: { label: string; hint?: string }[], initialIdx = 0): Promise<number> {
  return new Promise((resolve) => {
    let idx = initialIdx;
    const render = (first = false) => {
      if (!first) process.stdout.write(`\x1b[${options.length + 1}A`);
      console.log(`  ${C_CYAN}*${RESET}  ${C_WHITE}${BOLD}${title}${RESET}`);
      options.forEach((opt, i) => {
        const active = i === idx;
        const bullet = active ? `${C_GREEN}>${RESET}` : `${C_RAIL}+--------------------------------------------------------------------+${RESET}`;
        const label = active ? `${C_WHITE}${BOLD}${opt.label}${RESET}` : `${C_MUTED}${opt.label}${RESET}`;
        const hint = opt.hint ? ` ${C_RAIL} ${opt.hint}${RESET}` : "";
        process.stdout.write(`\x1b[2K  ${C_CYAN}|${RESET}  ${bullet} ${label}${hint}\n`);
      });
    };
    render(true);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const onData = (buf: Buffer) => {
      const s = buf.toString();
      if (s === "\u0003") { process.stdin.setRawMode(false); process.exit(0); }
      if (s === "\x1b[A" || s === "k") { idx = (idx - 1 + options.length) % options.length; render(false); }
      else if (s === "\x1b[B" || s === "j") { idx = (idx + 1) % options.length; render(false); }
      else if (s === "\r" || s === "\n") {
        process.stdin.removeListener("data", onData);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}`);
        resolve(idx);
      }
    };
    process.stdin.on("data", onData);
  });
}

async function ensureBackendInstalled(backend: string, hw: HardwareProbe): Promise<void> {
  if (backend === "llama.cpp" && !hw.hasLlamaServer) {
    const pick = await selectPrompt("llama.cpp (llama-server) is missing. Install automatically into ~/.opendex/bin?", [
      { label: "Yes  download & install llama.cpp automatically (Recommended)", hint: "No sudo required" },
      { label: "Skip  I will install llama-server manually", hint: "winget / brew / build from source" }
    ]);
    if (pick === 0) {
      const binDir = path.join(os.homedir(), ".opendex", "bin");
      fs.mkdirSync(binDir, { recursive: true });
      console.log(`  ${C_CYAN}|${RESET}  ${C_MUTED}Fetching latest llama.cpp release for ${process.platform}-${process.arch}...${RESET}`);
      const rel: any = await (await fetch(["https://github.com", "repos", "ggml-org", "llama.cpp", "releases", "latest"].join("/"), { headers: { "User-Agent": "OpenDex" } })).json();
      const assets: any[] = rel.assets || [];
      const osTag = process.platform === "win32" ? "win" : process.platform === "darwin" ? "macos" : "ubuntu";
      const archTag = process.arch === "arm64" ? "arm64" : "x64";
      const asset = assets.find((a) => {
        const n = String(a.name || "").toLowerCase();
        return n.includes("bin") && n.includes(osTag) && (n.includes(archTag) || (archTag === "x64" && n.includes("x86_64"))) && (n.endsWith(".zip") || n.endsWith(".tar.gz") || n.endsWith(".tgz")) && !n.includes("cuda") && !n.includes("rocm") && !n.includes("vulkan");
      });
      if (!asset) { console.log(`  ${C_RED} No prebuilt archive matched. Install via brew/winget or build llama.cpp.${RESET}\n`); return; }
      const archivePath = path.join(binDir, asset.name);
      fs.writeFileSync(archivePath, Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer()));
      if (asset.name.endsWith(".zip")) {
        if (process.platform === "win32") Bun.spawnSync(["powershell", "-NoProfile", "-Command", `Expand-Archive -Force '${archivePath}' '${binDir}'`]);
        else Bun.spawnSync(["unzip", "-o", archivePath, "-d", binDir]);
      } else {
        Bun.spawnSync(["tar", "-xzf", archivePath, "-C", binDir]);
      }
      fs.rmSync(archivePath, { force: true });
      const targetExe = process.platform === "win32" ? "llama-server.exe" : "llama-server";
      const findNested = (dir: string): string => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isFile() && ent.name === targetExe) return full;
          if (ent.isDirectory()) { const r = findNested(full); if (r) return r; }
        }
        return "";
      };
      const foundExe = findNested(binDir);
      if (foundExe && foundExe !== path.join(binDir, targetExe)) fs.copyFileSync(foundExe, path.join(binDir, targetExe));
      if (process.platform !== "win32" && fs.existsSync(path.join(binDir, targetExe))) fs.chmodSync(path.join(binDir, targetExe), 0o755);
      console.log(`  ${C_GREEN} Installed llama-server to ${path.join(binDir, targetExe)}${RESET}\n`);
    }
  } else if (backend === "transformers-server" && !hw.hasTransformers) {
    const pick = await selectPrompt("Python torch/transformers missing. Install via pip now?", [{ label: "Yes  run pip install torch transformers accelerate fastapi uvicorn" }, { label: "Skip" }]);
    if (pick === 0) Bun.spawnSync([process.platform === "win32" ? "python" : "python3", "-m", "pip", "install", "torch", "transformers", "accelerate", "fastapi", "uvicorn"], { stdio: ["inherit", "inherit", "inherit"] });
  }
}

async function textPrompt(title: string, placeholder = ""): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const hint = placeholder ? ` ${C_MUTED}[${placeholder}]${RESET}` : "";
  const ans = await rl.question(`  ${C_CYAN}*${RESET}  ${C_WHITE}${BOLD}${title}${RESET}${hint}\n  ${C_CYAN}|${RESET}  `);
  rl.close();
  console.log(`  ${C_RAIL}+--------------------------------------------------------------------+${RESET}`);
  return ans.trim();
}

export async function runModelWizardCLI(existingCfg?: AppConfig): Promise<AppConfig> {
  const hw = probeEnvironment();
  const cfg = existingCfg || loadConfig() || buildDefaultConfig();
  printHardwareCard(hw, "Model Profile Setup");

  const scanDirs = [process.cwd(), path.join(process.cwd(), "models"), path.join(os.homedir(), "models"), path.join(os.homedir(), "Downloads")];
  const discovered: string[] = [];
  for (const d of scanDirs) {
    try {
      for (const f of fs.readdirSync(d)) {
        if (/\.(gguf|safetensors|pt|pth|bin)$/i.test(f) && !f.toLowerCase().startsWith("mmproj")) {
          const full = path.join(d, f);
          if (!discovered.includes(full)) discovered.push(full);
        }
      }
    } catch {}
  }

  let modelPath = "";
  let det = detectCheckpointFormat("");
  if (discovered.length > 0) {
    const opts = [...discovered.map((fp) => ({ label: path.basename(fp), hint: path.dirname(fp) })), { label: "Enter a custom file path...", hint: ".gguf / .safetensors / .pt" }];
    const pick = await selectPrompt("Select a detected model checkpoint (/ + Enter):", opts);
    if (pick < discovered.length) {
      modelPath = discovered[pick];
      det = detectCheckpointFormat(modelPath);
    }
  }
  while (!det.valid) {
    const raw = await textPrompt("Full file path to model (.gguf / .safetensors / .pt):");
    modelPath = raw.replace(/^["']|["']$/g, "");
    det = detectCheckpointFormat(modelPath);
    if (!det.valid) console.log(`  ${C_RED} ${det.reason}${RESET}\n`);
  }

  if (det.backend === "llama.cpp" && !hw.hasLlamaServer) {
    const cmd = process.platform === "win32" ? "winget install llama.cpp" : process.platform === "darwin" ? "brew install llama.cpp" : "build llama-server from llama.cpp";
    console.log(`  ${C_AMBER} llama-server not detected. Install via: ${cmd}${RESET}\n`);
  } else if (det.backend === "transformers-server" && !hw.hasTransformers) {
    console.log(`  ${C_AMBER} torch/transformers not detected. Install via: pip install torch transformers accelerate${RESET}\n`);
  }

  const defName = path.basename(modelPath, path.extname(modelPath)).replace(/[-_](IQ|Q)\d.*$/i, "") || "Local-Model";
  const name = (await textPrompt("Model display name:", defName)) || defName;
  const ctxSize = parseInt(await textPrompt("Context window (tokens):", String(hw.recommendedContext)), 10) || hw.recommendedContext;
  const threads = parseInt(await textPrompt("CPU compute threads:", String(hw.physicalCores)), 10) || hw.physicalCores;
  const gpuLayers = hw.vramGb > 0 ? (parseInt(await textPrompt("GPU offload layers (0 = CPU only, 99 = full GPU):", String(hw.recommendedGpuLayers)), 10) ?? hw.recommendedGpuLayers) : 0;
  const thinkIdx = await selectPrompt("Default reasoning mode:", [{ label: "Fast mode (recommended)", hint: "Direct answers without long thinking preamble" }, { label: "Thinking mode", hint: "Streams step-by-step reasoning before acting" }]);
  const sbIdx = await selectPrompt("Default filesystem access for this model:", [{ label: "Unrestricted (full computer access)", hint: "Navigate entire PC; permission bits still protect writes/shell" }, { label: "Sandboxed to working directory", hint: "Lock file/shell access to workspace folder by default" }]);

  const profile: ModelProfile = {
    id: `model-${Date.now()}`, name, modelPath, checkpointFormat: det.format, backendRuntime: det.backend,
    contextSize: Math.max(2048, ctxSize), threads: Math.max(1, threads), batchThreads: hw.logicalCores,
    gpuLayers: Math.max(0, gpuLayers), enableThinkingByDefault: thinkIdx === 1, sandboxedByDefault: sbIdx === 1
  };
  saveModelProfile(profile);
  const updated = activateModelProfile(cfg, profile);
  console.log(`  ${C_CYAN}|${RESET}  ${C_GREEN}${BOLD}Saved & activated "${profile.name}"!${RESET}\n`);
  return updated;
}

export async function runModelManagerCLI(): Promise<AppConfig> {
  const cfg = loadConfig() || buildDefaultConfig();
  const models = loadModels();
  if (models.length === 0) return runModelWizardCLI(cfg);
  printHardwareCard(probeEnvironment(), "Model Switcher");
  const opts = [...models.map((m) => ({ label: m.name, hint: `${m.checkpointFormat}  ctx ${m.contextSize}  ${m.gpuLayers > 0 ? `${m.gpuLayers} GPU layers` : `${m.threads} CPU threads`}  sandbox:${m.sandboxedByDefault ? "on" : "off"}` })), { label: "+ Add & configure a new AI model", hint: "Run model setup wizard" }];
  const pick = await selectPrompt("Choose active model (/ + Enter):", opts);
  if (pick === models.length) return runModelWizardCLI(cfg);
  const updated = activateModelProfile(cfg, models[pick]);
  console.log(`  ${C_CYAN}|${RESET}  ${C_GREEN}${BOLD}Switched to "${models[pick].name}"${RESET}\n`);
  return updated;
}

export async function runInitialInstallCLI(): Promise<AppConfig> {
  const hw = probeEnvironment();
  const base = loadConfig() || buildDefaultConfig();
  printHardwareCard(hw, `First-Time Installer (${base.opendexDir})`);
  const agentName = (await textPrompt("Assistant name:", base.agentName)) || base.agentName;
  const userName = (await textPrompt("Your display name:", base.userName)) || base.userName;
  const permIdx = await selectPrompt("Default permission bits:", [
    { label: "Semi-Auto (Recommended)", hint: "Auto-runs read/web tools; asks before writes or shell" },
    { label: "Always Ask", hint: "Confirm every tool or shell action" },
    { label: "Full Access", hint: "Autonomous execution without confirmation prompts" }
  ]);
  const updated: AppConfig = { ...base, agentName, userName, defaultPermission: permIdx === 1 ? "ask" : permIdx === 2 ? "full" : "semi" };
  saveConfig(updated);
  return runModelWizardCLI(updated);
}

