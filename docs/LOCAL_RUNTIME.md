# BioNuclei local runtime

Status: **Experimental**. Version 0.2.0. For a step-by-step guide with a video, see [studio2-guide.html](https://burhanabdullah.github.io/BioNuclei-OpenLab/studio2-guide.html).

The website is a static page on GitHub Pages. It cannot run Python, an MCP server or a language model. The local runtime is a small program you install on your own computer. Studio 2.0 talks to it over a paired connection on `127.0.0.1`, and the runtime runs the BioImagingMCP server and its scientific tools on your machine.

```
Browser tab (Studio 2.0, from github.io)
   │  HTTP on 127.0.0.1:47615, paired, origin-checked, token per session
   ▼
bionuclei-runtime  (this program)
   │  encrypted workspace, audit log, typed tool contracts, approvals, cancel
   │  MCP over stdio (a real MCP client and server, separate processes)
   ▼
BioImagingMCP-BioNuclei server  (bionuclei-mcp)
   └─ inspect_image, predict_image, evaluate_image, compute_instance_metrics,
      load_result_summary, read_provenance  →  the existing BioNuclei engine
```

The assistant chooses tools through this same bridge and never calculates a measurement itself. It uses built-in rules unless you add a local language model (see Assistant).

## Install

Python 3.10 or newer.

```bash
python -m pip install "bionuclei[runtime] @ git+https://github.com/BurhanAbdullah/BioNuclei-OpenLab"
bionuclei-runtime doctor
bionuclei-runtime fetch-model      # downloads the trained model once and checks its SHA-256
```

From a clone of the repository: `python -m pip install -e '.[runtime]'`. For a smaller CPU-only PyTorch, install it first from `https://download.pytorch.org/whl/cpu`.

## Run and pair

```bash
bionuclei-runtime
```

It prints the address, the workspace and a pairing code such as `TRN5-4JWH-DMNT`. Open Studio 2.0, press Check connection, type the code and press Connect. The code works once. A new code appears in the window after it is used, after 5 wrong tries, and after 10 minutes. The session lasts 12 hours or until you disconnect or stop the runtime.

Options: `--port`, `--workspace`, `--retention-hours` (default 24) and `--allow-origin` for a local copy of the website, such as `--allow-origin http://127.0.0.1:8000`. There is no option to listen on another network address.

Your browser may ask whether the website may reach devices on your local network. That question is the browser's own safeguard. Allow it for `burhanabdullah.github.io` only. Chrome and Edge do not let the page reach the runtime until you do. If you blocked it, open the site settings from the icon left of the address and allow access to apps on this device (local network access).

## CPU or GPU

The runtime checks the computer when it starts and prints what it found, for example `Runs on: CPU, 8 cores, 16 GB RAM (no CUDA GPU, so the CPU)`. The CPU is the default and fully supported path. Nothing needs CUDA, cuDNN or GPU drivers. If PyTorch was installed with CUDA and sees an NVIDIA GPU, the runtime uses it. `--device cpu` keeps everything on the CPU, and `--device cuda` refuses to start without a GPU. Apple GPUs are reported but not used yet, because the engine is untested on them. On the CPU the engine uses smaller tiles (160 px) than on a GPU (256 px), so memory stays low. Studio 2.0 shows the device, and the approval text and the provenance name it.

## What the browser can do

| Call | Needs | Notes |
|---|---|---|
| `GET /v1/status` | nothing | Version, BioImagingMCP connected or not, model present. No secrets. |
| `POST /v1/pair` | the code | Returns a session token. |
| `GET /v1/tools` | token | The six tools above, each with a permission and an argument schema. |
| `POST /v1/images` | token | A TIFF, up to 256 MiB. Returns its SHA-256 as the image id. |
| `POST /v1/jobs` | token | `{tool, arguments, approved}`. Arguments are image ids or job ids, never paths. |
| `GET /v1/jobs/{id}`, `/files/{name}` | token | State, result, provenance, output files. |
| `POST /v1/jobs/{id}/cancel` | token | Stops the step by restarting the BioImagingMCP server. |
| `DELETE /v1/images/{id}`, `/v1/jobs/{id}` | token | Deletes the encrypted copies. |

Read tools (inspect, metrics, reading results) run when asked. Compute tools (segmentation, evaluation) need `"approved": true`, which Studio sends only after you confirm the step.

## Assistant (AI-assisted mode)

In Studio 2.0, choose **AI-assisted**, type what you want ("count the nuclei and measure them"), and press **Plan**. The runtime returns a plan of BioImagingMCP steps. Nothing runs until you press **Approve and run**. Steps that run the model still need that approval at `/v1/jobs`, checked by the runtime, not by the page. After the run the assistant writes a summary in three parts:

- Observed: numbers read from the run's own files (`results.json`, `measurements.csv`, provenance), each with its source.
- Check: things to look at, such as no pixel size in the file, nuclei cut by the image edge, or objects far smaller or larger than the median.
- Notes: the status (Experimental) and what the numbers do not show.

It understands everyday wording, such as "how many nuclei are in this image?". "Summarise the results" reads the last run, or starts one when there is none. "Which model made this?" reads its provenance. To score the model, add a label image under **Ground-truth labels**. When you ask for something it cannot do, such as foci, organelles, 3-D or tracking, it says so and names the Studio tool that can, where there is one.

A plan belongs to the image, plane and time point it was made for. If you change any of them, the plan is cleared, and outlines from a run still under way are not drawn on the new image. **Cancel** stops a run.

The planner is built-in rules by default. To let a language model choose the steps, install [Ollama](https://ollama.com) on the same computer, pull a model, and start the runtime with it:

```bash
ollama pull llama3.2
bionuclei-runtime --assistant-model llama3.2
```

The model runs on this computer and sees only your typed request and the list of tools. It never sees the image. Its answer is treated as untrusted: only known tool names are kept, the runtime fills in the ids, and any other answer falls back to the rules. The model never writes the summary, so it cannot invent a measurement. Routes: `POST /v1/assistant/plan` and `POST /v1/assistant/explain`. The audit log records the plan's steps, not your request text.

In Agentic mode, pressing Start approves every step of that one request, and the steps then run without stopping. The runtime makes the same checks on each call, only the six tools can run, and nothing leaves this computer. The provenance records `approved_by_user` because you pressed Start for that request.

## Security model

- **Only this computer.** The runtime listens on 127.0.0.1. Requests whose Host header is not 127.0.0.1, localhost or [::1] with the right port are refused, which blocks DNS rebinding.
- **Only listed websites.** Requests from other origins are refused before any route runs. CORS and Chrome's Private Network Access approval are given only to listed origins.
- **Pairing, then tokens.** Every call except status and pairing needs a token. Tokens are 256-bit random values held only in memory as SHA-256 hashes, bound to the website that paired, and valid 12 hours. Codes have about 60 bits and are compared in constant time.
- **No paths from the browser.** Tool arguments are typed models with no extra fields. Images and results are named by id. The BioImagingMCP server may touch only the runtime's scratch folder and the model cache, and its own path checks stay on.
- **Encrypted at rest.** Images and results are stored with AES-256-GCM. The 256-bit key is in `runtime.key` in the workspace, owner-only. Files are decrypted into a scratch folder for one call and deleted after it. Tampered files fail to decrypt. Folders are owner-only on macOS and Linux.
- **Audit log.** `audit.jsonl` records pairing, images added or deleted, jobs created, approved, finished or cancelled, with ids and times. It holds no image data and no file names.
- **Cancellation and time limits.** Each tool has a time limit. Cancel and time-outs restart the BioImagingMCP server process, so the computation stops.
- **Results without local paths.** Paths in tool results are replaced before they reach the browser.

What this does not protect against: another program running as you on the same computer, which can read the key file and the workspace. Treat the workspace like any folder of research data.

## Troubleshooting

| Message or symptom | Meaning |
|---|---|
| Port 47615 is in use | The runtime is already running, or another program has the port. Use `--port` and the same port in Studio. |
| "Pair this browser with the runtime first." | No token, an expired token, or the runtime restarted. Pair again with the code in its window. |
| "This website is not allowed to use the runtime." | The page is not on the list. Add a local copy with `--allow-origin`. |
| "The trained model is not downloaded." | Run `bionuclei-runtime fetch-model`. |
| "Your browser is blocking this page from reaching your computer." | The browser's local network permission is off for the site. Allow it in the site settings. |
| "A newer runtime is available" | The page expects runtime 0.2.0 or later. Install it again with `--upgrade --force-reinstall --no-deps`. |
| BioImagingMCP not connected | Open `biomcp-server.log` in the workspace. `bionuclei-runtime doctor` checks the MCP SDK. |

## Checks

`tests/test_runtime_security.py` covers pairing, expiry, origins and the encrypted store. `tests/test_runtime_bridge.py` runs the real bridge with a real MCP subprocess (a stand-in server, so CI needs no model) and covers the gate, typed arguments, approval, output files, provenance, the audit log, cancellation and unpairing. Both run in CI.
