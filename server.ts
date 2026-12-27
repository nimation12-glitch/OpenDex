import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { OPENDEX_DIR, type AppConfig } from "./config";

const HF_BRIDGE_PY = `import argparse, json, re, time, uuid, os, torch
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import uvicorn
from transformers import AutoTokenizer, AutoModelForCausalLM, TextIteratorStreamer
from threading import Thread

parser = argparse.ArgumentParser()
parser.add_argument("--model", required=True)
parser.add_argument("--host", default="127.0.0.1")
parser.add_argument("--port", type=int, default=8080)
parser.add_argument("--threads", type=int, default=4)
parser.add_argument("--gpu-layers", type=int, default=0)
args = parser.parse_args()

torch.set_num_threads(max(1, args.threads))
model_dir = args.model if os.path.isdir(args.model) else os.path.dirname(os.path.abspath(args.model))
device = "cuda" if (args.gpu_layers > 0 and torch.cuda.is_available()) else ("mps" if (args.gpu_layers > 0 and torch.backends.mps.is_available()) else "cpu")
dtype = torch.float16 if device != "cpu" else torch.float32

tokenizer = AutoTokenizer.from_pretrained(model_dir, trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(model_dir, torch_dtype=dtype, device_map="auto" if device != "cpu" else None, trust_remote_code=True)
if device == "cpu":
    model.to("cpu")
model.eval()

app = FastAPI()

@app.get("/health")
def health():
    return {"status": "ok", "device": device, "model": os.path.basename(model_dir)}

@app.post("/v1/chat/completions")
async def chat_completions(req: dict):
    messages = req.get("messages", [])
    tools = req.get("tools", [])
    max_tokens = int(req.get("max_tokens", 2048))
    temp = float(req.get("temperature", 0.6))
    top_p = float(req.get("top_p", 0.9))

    prompt = tokenizer.apply_chat_template(messages, tools=tools or None, tokenize=False, add_generation_prompt=True)
    inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
    streamer = TextIteratorStreamer(tokenizer, skip_prompt=True, skip_special_tokens=True)
    gen_kwargs = dict(**inputs, streamer=streamer, max_new_tokens=max_tokens, do_sample=temp > 0, temperature=max(0.01, temp), top_p=top_p)
    Thread(target=model.generate, kwargs=gen_kwargs, daemon=True).start()

    def event_stream():
        full = ""
        for piece in streamer:
            full += piece
            if "<tool_call>" not in full:
                chunk = {"choices": [{"delta": {"content": piece}}]}
                yield f"data: {json.dumps(chunk)}\n\n"
        tc_matches = re.findall(r"<tool_call>\s*(\{[\s\S]*?\})\s*</tool_call>", full)
        if tc_matches:
            tcs = []
            for idx, raw_json in enumerate(tc_matches):
                try:
                    obj = json.loads(raw_json)
                    tcs.append({"index": idx, "id": f"call_{uuid.uuid4().hex[:8]}", "type": "function", "function": {"name": obj.get("name", ""), "arguments": json.dumps(obj.get("arguments", {}))}})
                except Exception:
                    pass
            if tcs:
                yield f"data: {json.dumps({'choices': [{'delta': {'tool_calls': tcs}}]})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")

if __name__ == "__main__":
    uvicorn.run(app, host=args.host, port=args.port, log_level="error")
`;

function resolveBin(candidates: string[]): string {
  const extra = [path.join(OPENDEX_DIR, "bin"), "/opt/homebrew/bin", "/usr/local/bin", `${process.env.HOME || ""}/.local/bin`, process.cwd()];
  const dirs = [...extra, ...(process.env.PATH || "").split(path.delimiter)];
  for (const d of dirs) {
    if (!d) continue;
    for (const c of candidates) {
      const full = path.join(d, c);
      try { if (fs.existsSync(full) && fs.statSync(full).isFile()) return full; } catch {}
    }
  }
  return candidates[0];
}

export class UniversalModelServer {
  private proc: ChildProcess | null = null;
  private spawnError: string | null = null;
  private cfg: AppConfig;
  public readonly baseUrl: string;
  public readonly engineLabel: string;

  constructor(cfg: AppConfig) {
    this.cfg = cfg;
    this.baseUrl = `http://${cfg.serverHost}:${cfg.serverPort}`;
    this.engineLabel = cfg.backendRuntime;
  }

  public async isHealthy(): Promise<boolean> {
    try {
      const r = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      return r.ok;
    } catch { return false; }
  }

  public async start(onStage: (stageText: string) => void): Promise<void> {
    if (await this.isHealthy()) { onStage("Connected to active server"); return; }
    if (!fs.existsSync(this.cfg.modelPath)) throw new Error(`Checkpoint not found: ${this.cfg.modelPath}`);
    if (this.cfg.checkpointFormat === "gguf") await this.startLlamaCpp(onStage);
    else if (this.cfg.backendRuntime === "vllm") await this.startVllm(onStage);
    else await this.startHfBridge(onStage);
  }

  private async startLlamaCpp(onStage: (s: string) => void): Promise<void> {
    onStage(`Booting ${this.cfg.modelDisplayName} via llama.cpp...`);
    let ggufFile = this.cfg.modelPath;
    if (fs.statSync(ggufFile).isDirectory()) {
      const found = fs.readdirSync(ggufFile).find((f) => f.toLowerCase().endsWith(".gguf") && !f.toLowerCase().startsWith("mmproj"));
      if (!found) throw new Error("No .gguf file found in directory.");
      ggufFile = path.join(ggufFile, found);
    }
    const bin = resolveBin(process.platform === "win32" ? ["llama-server.exe", "llama-server"] : ["llama-server"]);
    const args = ["-m", ggufFile, "--jinja", "--reasoning", "auto", "-np", "1", "-ngl", String(this.cfg.gpuLayers), "-t", String(this.cfg.threads), "-tb", String(this.cfg.batchThreads), "-c", String(this.cfg.contextSize), "--host", this.cfg.serverHost, "--port", String(this.cfg.serverPort)];
    if (this.cfg.gpuLayers === 0 && process.platform !== "darwin") args.push("--device", "none");
    this.spawnError = null;
    const libDir = path.join(OPENDEX_DIR, "bin");
    const env = { ...process.env, LD_LIBRARY_PATH: `${libDir}:${process.env.LD_LIBRARY_PATH || ""}` };
    this.proc = spawn(bin, args, { stdio: "ignore", windowsHide: true, env });
    this.proc.on("error", (err: any) => { this.spawnError = err?.code === "ENOENT" ? "llama-server not installed. Run: opendex setup" : String(err?.message || err); });
    await this.waitForHealth(onStage, `Loading ${this.cfg.modelDisplayName} (.gguf)...`);
  }

  private async startHfBridge(onStage: (s: string) => void): Promise<void> {
    onStage(`Building checkpoint bridge for ${this.cfg.checkpointFormat}...`);
    fs.mkdirSync(OPENDEX_DIR, { recursive: true });
    const bridgeScript = path.join(OPENDEX_DIR, "hf_bridge.py");
    fs.writeFileSync(bridgeScript, HF_BRIDGE_PY, "utf8");
    const pyBin = resolveBin(process.platform === "win32" ? ["python.exe", "python3.exe"] : ["python3", "python"]);
    this.proc = spawn(pyBin, [bridgeScript, "--model", this.cfg.modelPath, "--host", this.cfg.serverHost, "--port", String(this.cfg.serverPort), "--threads", String(this.cfg.threads), "--gpu-layers", String(this.cfg.gpuLayers)], { stdio: "ignore", windowsHide: true });
    await this.waitForHealth(onStage, `Loading ${this.cfg.modelDisplayName} (${this.cfg.checkpointFormat})...`);
  }

  private async startVllm(onStage: (s: string) => void): Promise<void> {
    const targetDir = fs.statSync(this.cfg.modelPath).isFile() ? path.dirname(this.cfg.modelPath) : this.cfg.modelPath;
    this.proc = spawn(resolveBin(["vllm"]), ["serve", targetDir, "--host", this.cfg.serverHost, "--port", String(this.cfg.serverPort), "--max-model-len", String(this.cfg.contextSize)], { stdio: "ignore", windowsHide: true });
    await this.waitForHealth(onStage, `Starting vLLM for ${this.cfg.modelDisplayName}...`);
  }

  private async waitForHealth(onStage: (s: string) => void, loadMsg: string): Promise<void> {
    for (let i = 0; i < 240; i++) {
      if (await this.isHealthy()) return;
      if (this.spawnError) throw new Error(this.spawnError);
      if (this.proc && this.proc.exitCode !== null) throw new Error(`Server exited (${this.proc.exitCode}). Check runtime dependencies.`);
      if (i === 4) onStage(loadMsg);
      await Bun.sleep(500);
    }
    throw new Error("Timed out waiting for model server.");
  }

  public stop(): void {
    if (!this.proc || this.proc.killed) return;
    try {
      if (process.platform === "win32" && this.proc.pid) spawnSync("taskkill", ["/PID", String(this.proc.pid), "/T", "/F"], { stdio: "ignore" });
      else this.proc.kill("SIGTERM");
    } catch {}
    this.proc = null;
  }
}
