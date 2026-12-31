import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export type CheckpointFormat = "gguf" | "safetensors" | "pytorch";
export type BackendRuntime = "llama.cpp" | "transformers-server" | "vllm";
export type PermissionMode = "semi" | "ask" | "full";

export interface ModelProfile {
  id: string;
  name: string;
  modelPath: string;
  checkpointFormat: CheckpointFormat;
  backendRuntime: BackendRuntime;
  contextSize: number;
  threads: number;
  batchThreads: number;
  gpuLayers: number;
  enableThinkingByDefault: boolean;
  sandboxedByDefault: boolean;
}

export interface AppConfig {
  agentName: string;
  userName: string;
  opendexDir: string;
  sessionsDir: string;
  modelsFile: string;
  activeModelId: string;
  modelPath: string;
  modelDisplayName: string;
  checkpointFormat: CheckpointFormat;
  backendRuntime: BackendRuntime;
  brainDir: string;
  sandboxDir: string;
  sandboxEnabled: boolean;
  serverHost: string;
  serverPort: number;
  threads: number;
  batchThreads: number;
  gpuLayers: number;
  contextSize: number;
  maxTokens: number;
  theme: string;
  defaultPermission: PermissionMode;
  enableThinkingByDefault: boolean;
  sandboxedByDefault: boolean;
}

export const OPENDEX_DIR = path.join(os.homedir(), ".opendex");
export const CONFIG_PATH = path.join(OPENDEX_DIR, "config.json");
export const MODELS_PATH = path.join(OPENDEX_DIR, "models.json");
export const SESSIONS_DIR = path.join(OPENDEX_DIR, "sessions");

export function ensureOpendexDirs(): void {
  fs.mkdirSync(OPENDEX_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

export function getCpuModelName(): string {
  const cpus = os.cpus();
  if (!cpus || cpus.length === 0) return "CPU";
  return cpus[0].model.replace(/\s+/g, " ").trim();
}

export function getPhysicalCoreGuess(): number {
  return Math.max(1, Math.floor((os.cpus()?.length || 4) / 2));
}

export function detectCheckpointFormat(targetPath: string): { valid: boolean; format: CheckpointFormat; backend: BackendRuntime; reason?: string } {
  const cleaned = targetPath.trim().replace(/^["']|["']$/g, "");
  if (!cleaned || !fs.existsSync(cleaned)) return { valid: false, format: "gguf", backend: "llama.cpp", reason: "Path does not exist." };
  const stat = fs.statSync(cleaned);
  const checkExt = (name: string) => {
    const low = name.toLowerCase();
    if (low.endsWith(".gguf")) return { valid: true, format: "gguf" as CheckpointFormat, backend: "llama.cpp" as BackendRuntime };
    if (low.endsWith(".safetensors")) return { valid: true, format: "safetensors" as CheckpointFormat, backend: "transformers-server" as BackendRuntime };
    if (low.endsWith(".pt") || low.endsWith(".pth") || low.endsWith(".bin")) return { valid: true, format: "pytorch" as CheckpointFormat, backend: "transformers-server" as BackendRuntime };
    return null;
  };
  if (stat.isFile()) return checkExt(cleaned) || { valid: false, format: "gguf", backend: "llama.cpp", reason: "Use .gguf, .safetensors, .pt, .bin, or a model folder." };
  if (stat.isDirectory()) {
    for (const f of fs.readdirSync(cleaned)) {
      if (f.toLowerCase().startsWith("mmproj")) continue;
      const hit = checkExt(f);
      if (hit) return hit;
    }
    return { valid: false, format: "safetensors", backend: "transformers-server", reason: "No weights found inside folder." };
  }
  return { valid: false, format: "gguf", backend: "llama.cpp", reason: "Invalid path." };
}

export function loadModels(): ModelProfile[] {
  ensureOpendexDirs();
  if (!fs.existsSync(MODELS_PATH)) return [];
  try { return JSON.parse(fs.readFileSync(MODELS_PATH, "utf8")) as ModelProfile[]; } catch { return []; }
}

export function saveModelProfile(profile: ModelProfile): ModelProfile[] {
  const list = loadModels().filter((m) => m.id !== profile.id);
  list.unshift(profile);
  fs.writeFileSync(MODELS_PATH, JSON.stringify(list, null, 2), "utf8");
  return list;
}

export function buildDefaultConfig(): AppConfig {
  ensureOpendexDirs();
  const phys = getPhysicalCoreGuess();
  return {
    agentName: "OpenDex", userName: os.userInfo().username || "User", opendexDir: OPENDEX_DIR, sessionsDir: SESSIONS_DIR,
    modelsFile: MODELS_PATH, activeModelId: "", modelPath: "", modelDisplayName: "No-Model", checkpointFormat: "gguf",
    backendRuntime: "llama.cpp", brainDir: OPENDEX_DIR, sandboxDir: process.cwd(), sandboxEnabled: false,
    serverHost: "127.0.0.1", serverPort: 8080, threads: phys, batchThreads: os.cpus()?.length || phys * 2,
    gpuLayers: 0, contextSize: 8192, maxTokens: 2048, theme: "zinc", defaultPermission: "semi", enableThinkingByDefault: false, sandboxedByDefault: false
  };
}

export function activateModelProfile(cfg: AppConfig, m: ModelProfile): AppConfig {
  const next: AppConfig = {
    ...cfg, activeModelId: m.id, modelPath: m.modelPath, modelDisplayName: m.name, checkpointFormat: m.checkpointFormat,
    backendRuntime: m.backendRuntime, contextSize: m.contextSize, threads: m.threads, batchThreads: m.batchThreads,
    gpuLayers: m.gpuLayers, enableThinkingByDefault: m.enableThinkingByDefault, sandboxedByDefault: m.sandboxedByDefault,
    sandboxEnabled: m.sandboxedByDefault, sandboxDir: process.cwd()
  };
  saveConfig(next);
  return next;
}

export function loadConfig(): AppConfig | null {
  ensureOpendexDirs();
  if (!fs.existsSync(CONFIG_PATH)) return null;
  try { return { ...buildDefaultConfig(), ...JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) }; } catch { return null; }
}

export function saveConfig(cfg: AppConfig): void {
  ensureOpendexDirs();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf8");
}
