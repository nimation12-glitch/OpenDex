# OpenDex

**A fast, local-first terminal AI coding agent.**

OpenDex brings a modern, keyboard-driven agentic TUI directly to your terminal—powered entirely by your own local weights. Point it at any `.gguf`, `.safetensors`, or `.pt` checkpoint, and OpenDex automatically detects your CPU, RAM, and GPU hardware, spins up an inference server, and gives you full control over sandboxing, permissions, and isolated sessions.

---

## Why OpenDex?

- **Zero-Config Local Servers:** Automatically launches `llama.cpp` for `.gguf` files or builds a local OpenAI-compatible Transformers server for `.safetensors` and PyTorch checkpoints.
- **Hardware-Aware Setup:** Probes your CPU cores, system RAM, NVIDIA CUDA VRAM, or Apple Silicon Metal to configure optimal context windows, threads, and GPU layer offloading.
- **Flexible Sandboxing (`/sandbox`):** Work unrestricted across your entire machine (`sandbox: off`) or lock file and shell execution to a specific project directory (`/sandbox ./app`) on the fly.
- **Granular Permission Modes (Codex-style):** Switch seamlessly between **Approve for me** (only asks for actions detected as potentially unsafe), **Ask for approval** (always asks to edit external files and use the internet), and **Full access** (unrestricted internet and filesystem).
- **Multi-Model Profiles (`/model`):** Save multiple local checkpoints with their own context sizes, reasoning defaults, and sandbox policies, and switch between them anytime.
- **Rich Terminal UI:** Live streaming reasoning accordions, syntax-highlighted Markdown, inline line-numbered diffs (`← Patched`), background task execution, and prompt queuing (`QUEUED`).
- **Isolated Sessions & Custom Safeguards:** Every session keeps its own isolated context and memory in `~/.opendex/sessions/`, governed by editable safety rules in `~/.opendex/system_prompt.md`.

---

## Quickstart

### 1. Prerequisites
- **[Bun](https://bun.sh)** (`v1.1` or newer)
- **For `.gguf` models:** `llama-server` from [llama.cpp](https://github.com)
  - **Windows:** `winget install llama.cpp`
  - **macOS:** `brew install llama.cpp`
  - **Linux:** Build `llama-server` from `llama.cpp` and add it to your `PATH`
- **For `.safetensors` / `.pt` models:** Python 3 with `torch`, `transformers`, `accelerate`, `fastapi`, and `uvicorn`

### 2. Install

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/nimation12-glitch/OpenDex/main/install.ps1 | iex
```

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/nimation12-glitch/OpenDex/main/install.sh | bash
```

**npm (once published):**
```bash
npm install -g opendex
```

Or manually:
```bash
git clone https://github.com/nimation12-glitch/OpenDex.git
cd OpenDex
bun install
```

### 3. Configure & Launch
Run the interactive setup wizard once to detect your hardware and add your first model:
```bash
opendex setup
```

Then launch OpenDex from any project folder:
```bash
opendex
```

---

## Commands & Shortcuts

Type `/` in the prompt box for autocomplete, or press `Ctrl+P` to open the Command Palette.

| Command / Shortcut | Action |
| :--- | :--- |
| `opendex` | Start the OpenDex TUI in the current directory |
| `opendex setup` | Run the interactive hardware & first-time setup wizard |
| `opendex model` or `/model` | Add a new model checkpoint or switch active models |
| `/sandbox <DIR>` | Restrict file and shell operations to `<DIR>` |
| `/sandbox off` | Allow unrestricted access across your filesystem |
| `/sessions` (`Ctrl+S`) | Switch, fork, or delete isolated sessions |
| `/think` (`Ctrl+T`) | Toggle step-by-step reasoning mode |
| `/compact` (`Ctrl+K`) | Summarize and compress conversation context |
| `/prompt` | Reload system instructions from `~/.opendex/system_prompt.md` |
| `/copy` | Copy the last assistant response to your clipboard |
| `Esc` | Interrupt active generation or tool execution |

---

## Configuration & Storage

OpenDex keeps your workspace clean by storing all user configuration, model profiles, sessions, and safeguards in **`~/.opendex/`**:

- `~/.opendex/config.json` — Default permissions and active model selection
- `~/.opendex/models.json` — Saved model checkpoints and hardware settings
- `~/.opendex/system_prompt.md` — Editable system instructions and safety boundaries
- `~/.opendex/sessions/` — Isolated JSON session histories

---

## License

MIT



