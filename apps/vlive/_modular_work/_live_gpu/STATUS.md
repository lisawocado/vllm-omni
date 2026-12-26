# Live GPU Setup & Round 1 + Round 2 + Round 3 Status (`_live_gpu/`)

## 1. Colab G4 Dual-Model Runtime & Tunnel Teardown Confirmation (TERMINATED — 0 ACTIVE SESSIONS)

- **Colab session**: `[vlive] gpu-g4-s-euw4a4-6gbmixsna4zv` (`1x NVIDIA RTX PRO 6000 Blackwell Server Edition`, `97,887 MiB` = `95.59 GiB` VRAM, `europe-west4`)
- **Co-located live servers benchmarked on single 96 GB G4 (`90,733 / 97,887 MiB` = `92.7%` VRAM, `6,518 MiB` free)**:
  - **`:8091`** — `Qwen/Qwen3-Omni-30B-A3B-Instruct` (`vllm==0.34.0` + `vllm-omni[server-vad]==0.34.0`, `/content/qwen3_omni_duplex_dual.yaml`, `--allowed-origins '["*"]'`):
    - Stage 0 Thinker (`0.67`): `64,932 MiB` (`3.21 GiB` KV cache, `max_model_len=16384`)
    - Stage 1 Talker (`0.095`): `9,660 MiB` (`max_model_len=4096`)
    - Stage 2 Code2Wav (`0.048`): `3,192 MiB` (`max_num_batched_tokens=65536`)
  - **`:8092`** — `allenai/molmoweb2_9B` (`Qwen3_5ForConditionalGeneration`, `--quantization fp8 --gpu-memory-utilization 0.145 --max-model-len 16384 --max-num-seqs 4 --allowed-origins '["*"]'`):
    - `VLLM::EngineCore`: `12,924 MiB` (`max_model_len=16384`)
- **Teardown verified (`2026-12-25 19:07 PST`)**:
  - `colab stop -s vlive` -> `[colab] Session terminated.`
  - `colab sessions` -> `[colab] No active sessions found on server.`
  - Local `:8091` + `:8092` SSH tunnel daemon (`_live_gpu/start_tunnel.sh`) -> **Stopped** (`0` running background tasks).
  - `colab usage` -> **`Current balance: 1821.92 compute units`** (`12.63` CU used in Round 3 across 55 live dual-model browser jobs + 7 wire probes; `28.16` CU total across all 138 live browser jobs in Rounds 1–3 out of `1850.08`), **`Usage rate: 0.00/hr`**, **`Active assignments: 0`**.

## 2. Benchmark Output Directories in `_live_gpu/`

- `_live_gpu/LIVE-RESULTS.md` — Complete paired statistical, latency, VRAM, and raw-trace report across Round 1, Round 2 (`Delivery 1` vs `Delivery 2 V3` vs `Delivery 2 V4`), and **Round 3 (`14-model-graph` Two-Model Heterogeneous Collaboration: `Qwen3-Omni-30B` + `allenai/molmoweb2_9B`)**.
- **Round 3 Dual-Model Heterogeneous Benchmark Runs (`_live_gpu/composed_all14`, `[01..14]`)**:
  - `_live_gpu/dual_mode_a_split_full12/` — Mode A V1 (`#124`, 12 jobs): **8 / 12 `right` (`66.7%`)**, `0` unwanted sends, `0` needless asks (`106` `:8092` calls, `1,350 ms` median).
  - `_live_gpu/dual_mode_a_split_full12_v2/` — Mode A V2 (`#128`, 12 jobs): **9 / 12 `right` (`75.0%`, `+33.3 pp` over single-model D2 V4 and `3.0x` D1's `25.0%`)**, `0` unwanted sends, `0` needless asks (`125` `:8092` calls, `1,886 ms` median).
  - `_live_gpu/dual_mode_b_pipe_map_grounder_full12/` — Mode B (`pipe` + custom `map_grounder`, 12 jobs): **5 / 12 `right` (`41.7%`)**, `0` unwanted sends, `0` needless asks (`0` `:8092` calls across 10/11 symbolic DOM jobs; `6` `molmo_map_grounder` calls at `921 ms` median on drawing targets).
  - `_live_gpu/dual_mode_c_iterate_debate_full12_v2/` — Mode C1 (`iterate` 2-model cross-dialect `debate`, 12 jobs): **9 / 12 `right` (`75.0%`)**, `0` unwanted sends, `0` needless asks (`165` `molmo_debater` `:8092` calls at `2,260 ms` median + `165` `qwen_debater` `:8091` calls at `2,238 ms` median; proved live Round-1 cross-dialect peer convergence on `commerce.filter_lamps` and dual-server `Stop` abort on `library.summer_list`).
  - `_live_gpu/dual_mode_c_propose_critique_spot2/` — Mode C2 (`iterate` `propose_critique`: `molmo_proposer` `:8092` -> `qwen_critic` `:8091`, 2 jobs): **2 / 2 `right` (`100%`)**, `0` unwanted sends (`qwen_critic` `717 ms` median).
- **Rounds 1 & 2 Single-Model Runs (`83` live jobs)**:
  - `_live_gpu/hand_out/` (`12/12`), `_live_gpu/smoke_delivery1/` (`3/3`), `_live_gpu/bench_delivery1/` (`9/24`), `_live_gpu/bench_delivery2/` (`10/24`), `_live_gpu/bench_delivery2_v4/` (`11/24`), `_live_gpu/live_item11_split/` (`2/2`), `_live_gpu/live_item12_talkback/` (`2/2`), `_live_gpu/live_item13_ablate/` (`0/2` vs `2/2` causal `strictSend`).
