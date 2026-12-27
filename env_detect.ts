import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export interface HardwareProbe {
  cpuName: string;
  arch: string;
  physicalCores: number;
  logicalCores: number;
  totalRamGb: number;
  freeRamGb: number;
  recommendedContext: number;
  gpuName: string;
  vramGb: number;
  recommendedGpuLayers: number;
  hasLlamaServer: boolean;
  llamaServerPath: string;
  hasPython: boolean;
  hasTransformers: boolean;
}

function findExecutable(names: string[], extraDirs: string[] = []): string {
  const sysDirs = ["/opt/homebrew/bin", "/usr/local/bin", `${process.env.HOME || ""}/.local/bin`, "/usr/bin"];
  const pathDirs = [...sysDirs, ...(process.env.PATH || "").split(path.delimiter)];
  for (const dir of [...extraDirs, ...pathDirs]) {
    if (!dir) continue;
    for (const n of names) {
      const full = path.join(dir, n);
      try { if (fs.existsSync(full) && fs.statSync(full).isFile()) return full; } catch {}
    }
  }
  return "";
}

export function probeEnvironment(): HardwareProbe {
  const cpus = os.cpus() || [];
  const cpuName = (cpus[0]?.model || "Unknown CPU").replace(/\s+/g, " ").trim();
  const logicalCores = cpus.length || 4;
  const physicalCores = Math.max(1, Math.floor(logicalCores / 2));
  const totalRamGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const freeRamGb = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
  const recommendedContext = totalRamGb >= 32 ? 16384 : totalRamGb >= 16 ? 10000 : 4096;

  let gpuName = "None (CPU inference)";
  let vramGb = 0;
  let recommendedGpuLayers = 0;

  try {
    const smi = Bun.spawnSync(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { stdout: "pipe", stderr: "ignore" });
    const out = new TextDecoder().decode(smi.stdout).trim();
    if (smi.exitCode === 0 && out) {
      const [name, mbStr] = out.split("\n")[0].split(",").map((s) => s.trim());
      vramGb = Math.round((parseInt(mbStr || "0", 10) / 1024) * 10) / 10;
      gpuName = `${name} (${vramGb} GB VRAM)`;
      recommendedGpuLayers = vramGb >= 16 ? 99 : vramGb >= 8 ? 32 : vramGb >= 4 ? 16 : 0;
    }
  } catch {}

  if (vramGb === 0 && process.platform === "darwin" && process.arch === "arm64") {
    gpuName = `Apple Silicon Metal (${totalRamGb} GB Unified)`;
    recommendedGpuLayers = 99;
  }

  const localDirs = [process.cwd(), path.join(process.cwd(), "bin"), path.join(os.homedir(), ".opendex", "bin")];
  const llamaServerPath = findExecutable(process.platform === "win32" ? ["llama-server.exe", "llama-server"] : ["llama-server"], localDirs);
  const pyPath = findExecutable(process.platform === "win32" ? ["python.exe", "python3.exe"] : ["python3", "python"]);
  let hasTransformers = false;
  if (pyPath) {
    try { hasTransformers = Bun.spawnSync([pyPath, "-c", "import torch, transformers"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0; } catch {}
  }

  return { cpuName, arch: `${process.platform}-${process.arch}`, physicalCores, logicalCores, totalRamGb, freeRamGb, recommendedContext, gpuName, vramGb, recommendedGpuLayers, hasLlamaServer: Boolean(llamaServerPath), llamaServerPath, hasPython: Boolean(pyPath), hasTransformers };
}


