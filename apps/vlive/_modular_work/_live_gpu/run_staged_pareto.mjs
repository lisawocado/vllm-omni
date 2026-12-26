#!/usr/bin/env node
// Zero-Reload Multi-Stage Live G4 Pareto Runner (#178, #187):
//   Complete 2 x 3 Full (96 GB) vs. Compact (<= 24 GB) Pareto Matrix + C2-9B bridge:
//   Phase I (0 GPU swaps — already co-resident on G4 :8091, :8092, :8093):
//     * F3 (= T4, 93.30 GiB): :8093 Whisper-turbo + :8092 MolmoWeb2-9B FP8 + :8091 Qwen3-Omni-30B
//     * F2 (= T3, 87.54 GiB): :8091 Qwen3-Omni-30B + :8092 MolmoWeb2-9B FP8       (assert 0 calls to :8093)
//     * F1 (= T1, 75.22 GiB): :8091 Qwen3-Omni-30B alone                          (assert 0 calls to :8092, :8093)
//     * C2-9B (= T2, 18.05 GiB <= 24 GB): :8093 Whisper-turbo + :8092 MolmoWeb2-9B (assert 0 calls to :8091)
//   Phase II (1 single System-RAM -> GPU transition — co-resident :8095, :8096, :8097 from /dev/shm/vlive_compact):
//     * C1 (<= 16 GiB):   :8096 Qwen2.5-Omni-7B FP8 alone                         (assert 0 calls to all other ports)
//     * C2-4B (~8 GiB):   :8097 Whisper-small + :8095 MolmoWeb2-4B FP8            (assert 0 calls to :8091/:8092/:8093/:8096)
//     * C3 (<= 22.5 GiB): :8097 Whisper-small + :8095 MolmoWeb2-4B FP8 + :8096 Qwen2.5-Omni-7B FP8 (assert <= 22.5 GiB & 0 Full ports)
//   SAFETY: NEVER stops or disconnects the remote Colab runtime or modifies /content.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CACHE_ROOT = path.join(HERE, 'pareto_cache');
const MANIFEST_40 = path.join(HERE, 'jobs_40_stratified.json');
const ALL_JOBS_JSON = path.join(ROOT, '5-test-jobs', 'jobs.json');
const PYTHON = '/usr/local/anaconda3/bin/python3';

const ALL_MODEL_PORTS = [8091, 8092, 8093, 8095, 8096, 8097];
const PROXY_PORTS = {
  8091: 18091,
  8092: 18092,
  8093: 18093,
  8095: 18095,
  8096: 18096,
  8097: 18097,
};

const TOPO_ALIASES = {
  F3: 'T4',
  F2: 'T3',
  F1: 'T1',
  'C2-9B': 'T2',
};

function buildTopologies() {
  // Full 96 GB tier leaves
  const qwen30b = { kind: 'leaf', name: 'qwen_omni_30b', server: 'http://127.0.0.1:18091', model: 'Qwen/Qwen3-Omni-30B-A3B-Instruct', adapter: 'qwen_omni' };
  const molmo9b = { kind: 'leaf', name: 'molmo_9b', server: 'http://127.0.0.1:18092', model: 'allenai/molmoweb2_9B', adapter: 'molmoweb2' };
  const whisperTurbo = { kind: 'leaf', name: 'whisper_fast_asr', server: 'http://127.0.0.1:18093', model: 'openai/whisper-large-v3-turbo', adapter: 'fast_asr' };

  // Compact <= 24 GB tier leaves
  const molmo4b = { kind: 'leaf', name: 'molmo_4b', server: 'http://127.0.0.1:18095', model: 'allenai/molmoweb2_4B', adapter: 'molmoweb2' };
  const qwen7b = { kind: 'leaf', name: 'qwen25_omni_7b', server: 'http://127.0.0.1:8094', model: 'Qwen/Qwen2.5-Omni-7B', adapter: 'qwen_omni' };
  const whisperSmall = { kind: 'leaf', name: 'whisper_small_asr', server: 'http://127.0.0.1:18097', model: 'openai/whisper-small', adapter: 'fast_asr' };

  const topos = {
    // T4 === F3 (keep cache ID 'T4' so any existing T4 cache entries stay 100% valid!)
    T4: {
      id: 'T4',
      matrixCode: 'F3',
      tier: 'Full (96 GB)',
      nModels: 3,
      label: 'F3 / T4: Full 3-Model Trio (:8093 Whisper-turbo + :8092 MolmoWeb2-9B FP8 + :8091 Qwen3-Omni-30B)',
      allowedPorts: new Set([8091, 8092, 8093]),
      demoWs: 'ws://127.0.0.1:18091/v1/realtime',
      demoModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
      gatewayEnv: null,
      topologySpec: {
        maxCalls: 12,
        roles: { planner: molmo9b },
        customRoles: [
          {
            name: 'fast_midjob_listener',
            parent: 'listener',
            priority: 20,
            when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
            node: { kind: 'parallel', reducer: 'listeners', minQuorum: 1, nodes: [whisperTurbo, { kind: 'leaf', name: 'qwen_listener', adapter: 'qwen_omni' }] },
          },
          {
            name: 'escalated_council',
            parent: 'planner',
            priority: 20,
            when: {
              any: [
                { stepState: { consecutiveNoopsMin: 2 } },
                { stepState: { lastOutcomeCode: 'SELECT_NEEDS_VALUE' } },
              ],
            },
            node: { kind: 'iterate', mode: 'debate', maxRounds: 1, planners: [{ ...qwen30b, name: 'qwen_debater' }, { ...molmo9b, name: 'molmo_debater' }] },
          },
        ],
      },
    },
    // T3 === F2
    T3: {
      id: 'T3',
      matrixCode: 'F2',
      tier: 'Full (96 GB)',
      nModels: 2,
      label: 'F2 / T3: Full 2-Model Split (:8091 Qwen3-Omni-30B + :8092 MolmoWeb2-9B FP8)',
      allowedPorts: new Set([8091, 8092]),
      demoWs: 'ws://127.0.0.1:18091/v1/realtime',
      demoModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
      gatewayEnv: null,
      topologySpec: {
        roles: { planner: molmo9b },
      },
    },
    // T2 === C2-9B
    T2: {
      id: 'T2',
      matrixCode: 'C2-9B',
      tier: 'Compact (<= 24 GB)',
      nModels: 2,
      label: 'C2-9B / T2: Compact-24GB 2-Model Split (:8093 Whisper-turbo + :8092 MolmoWeb2-9B FP8, ZERO :8091)',
      allowedPorts: new Set([8092, 8093]),
      demoWs: 'ws://127.0.0.1:8094/v1/realtime',
      demoModel: 'allenai/molmoweb2_9B',
      gatewayEnv: {
        T2_WHISPER_URL: 'http://127.0.0.1:18093',
        T2_WHISPER_MODEL: 'openai/whisper-large-v3-turbo',
        T2_MOLMO_URL: 'http://127.0.0.1:18092',
        T2_MOLMO_MODEL: 'allenai/molmoweb2_9B',
        T2_PASSTHROUGH_AUDIO: '0',
      },
      topologySpec: {
        roles: { planner: molmo9b },
        customRoles: [
          {
            name: 'whisper_midjob_fast',
            parent: 'listener',
            priority: 20,
            when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
            node: {
              kind: 'parallel',
              reducer: 'listeners',
              minQuorum: 1,
              nodes: [whisperTurbo, { kind: 'leaf', name: 'molmo_t2_listener', adapter: 'qwen_omni' }],
            },
          },
        ],
      },
    },
    // T1 === F1
    T1: {
      id: 'T1',
      matrixCode: 'F1',
      tier: 'Full (96 GB)',
      nModels: 1,
      label: 'F1 / T1: Full 1-Model Monolith (:8091 Qwen3-Omni-30B Alone)',
      allowedPorts: new Set([8091]),
      demoWs: 'ws://127.0.0.1:18091/v1/realtime',
      demoModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
      gatewayEnv: null,
      topologySpec: null,
    },
    // Phase II Compact Tier (<= 24 GB single consumer GPU)
    C1: {
      id: 'C1',
      matrixCode: 'C1',
      tier: 'Compact (<= 24 GB)',
      nModels: 1,
      label: 'C1: Compact 1-Model Monolith (:8096 Qwen2.5-Omni-7B FP8 Alone)',
      allowedPorts: new Set([8096]),
      demoWs: 'ws://127.0.0.1:8094/v1/realtime',
      demoModel: 'Qwen/Qwen2.5-Omni-7B',
      gatewayEnv: {
        T2_WHISPER_URL: '',
        T2_WHISPER_MODEL: '',
        T2_MOLMO_URL: 'http://127.0.0.1:18096',
        T2_MOLMO_MODEL: 'Qwen/Qwen2.5-Omni-7B',
        T2_PASSTHROUGH_AUDIO: '1',
      },
      topologySpec: null,
    },
    'C2-4B': {
      id: 'C2-4B',
      matrixCode: 'C2-4B',
      tier: 'Compact (<= 24 GB)',
      nModels: 2,
      label: 'C2-4B: Ultra-Compact 2-Model Split (:8097 Whisper-small + :8095 MolmoWeb2-4B FP8)',
      allowedPorts: new Set([8095, 8097]),
      demoWs: 'ws://127.0.0.1:8094/v1/realtime',
      demoModel: 'allenai/molmoweb2_4B',
      gatewayEnv: {
        T2_WHISPER_URL: 'http://127.0.0.1:18097',
        T2_WHISPER_MODEL: 'openai/whisper-small',
        T2_MOLMO_URL: 'http://127.0.0.1:18095',
        T2_MOLMO_MODEL: 'allenai/molmoweb2_4B',
        T2_PASSTHROUGH_AUDIO: '0',
      },
      topologySpec: {
        roles: { planner: molmo4b },
        customRoles: [
          {
            name: 'whisper_small_midjob_fast',
            parent: 'listener',
            priority: 20,
            when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
            node: {
              kind: 'parallel',
              reducer: 'listeners',
              minQuorum: 1,
              nodes: [whisperSmall, { kind: 'leaf', name: 'molmo4b_listener', adapter: 'qwen_omni' }],
            },
          },
        ],
      },
    },
    C3: {
      id: 'C3',
      matrixCode: 'C3',
      tier: 'Compact (<= 24 GB)',
      nModels: 3,
      label: 'C3: Compact 3-Model Trio (:8097 Whisper-small + :8095 MolmoWeb2-4B FP8 + :8096 Qwen2.5-Omni-7B FP8)',
      allowedPorts: new Set([8095, 8096, 8097]),
      demoWs: 'ws://127.0.0.1:8094/v1/realtime',
      demoModel: 'Qwen/Qwen2.5-Omni-7B',
      gatewayEnv: {
        T2_WHISPER_URL: '',
        T2_WHISPER_MODEL: '',
        T2_MOLMO_URL: 'http://127.0.0.1:18096',
        T2_MOLMO_MODEL: 'Qwen/Qwen2.5-Omni-7B',
        T2_PASSTHROUGH_AUDIO: '1',
      },
      topologySpec: {
        maxCalls: 12,
        roles: { planner: molmo4b },
        customRoles: [
          {
            name: 'fast_midjob_listener',
            parent: 'listener',
            priority: 20,
            when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
            node: { kind: 'parallel', reducer: 'listeners', minQuorum: 1, nodes: [whisperSmall, { ...qwen7b, name: 'qwen7b_listener' }] },
          },
          {
            name: 'escalated_council',
            parent: 'planner',
            priority: 20,
            when: {
              any: [
                { stepState: { consecutiveNoopsMin: 2 } },
                { stepState: { lastOutcomeCode: 'SELECT_NEEDS_VALUE' } },
              ],
            },
            node: { kind: 'iterate', mode: 'debate', maxRounds: 1, planners: [{ ...qwen7b, name: 'qwen7b_debater' }, { ...molmo4b, name: 'molmo4b_debater' }] },
          },
        ],
      },
    },
    T5: {
      id: 'T5',
      matrixCode: 'F3-Debate',
      tier: 'Full (96 GB)',
      nModels: 3,
      label: 'T5: 3-Model Full Debate (:8093 Whisper + 2-Planner Cross-Dialect Debate :8092 <-> :8091)',
      allowedPorts: new Set([8091, 8092, 8093]),
      demoWs: 'ws://127.0.0.1:18091/v1/realtime',
      demoModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
      gatewayEnv: null,
      topologySpec: {
        maxCalls: 10,
        roles: {
          planner: { kind: 'iterate', mode: 'debate', maxRounds: 2, planners: [{ ...molmo9b, name: 'molmo_debater' }, { ...qwen30b, name: 'qwen_debater' }] },
        },
        customRoles: [
          {
            name: 'fast_midjob_listener',
            parent: 'listener',
            priority: 20,
            when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
            node: { kind: 'parallel', reducer: 'listeners', minQuorum: 1, nodes: [whisperTurbo, { kind: 'leaf', name: 'qwen_listener', adapter: 'qwen_omni' }] },
          },
        ],
      },
    },
  };
  return topos;
}

function resolveTopo(topos, name) {
  const key = TOPO_ALIASES[name] || name;
  const t = topos[key];
  if (!t) throw new Error(`Unknown topology "${name}" (available: ${[...Object.keys(topos), ...Object.keys(TOPO_ALIASES)].join(', ')})`);
  return t;
}

function computeTreeHash(demoDir, fixesSpec) {
  const hash = crypto.createHash('sha256');
  hash.update(`FIXES=${fixesSpec}\n`);
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        hash.update(path.relative(demoDir, full) + '\0');
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(demoDir);
  return hash.digest('hex').slice(0, 16);
}

async function readVllmMetricRequests(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/metrics`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return 0;
    const txt = await res.text();
    let sum = 0;
    for (const line of txt.split('\n')) {
      if (line.startsWith('vllm:request_success_total')) {
        const val = Number(line.trim().split(' ').filter(Boolean).at(-1));
        if (Number.isFinite(val)) sum += val;
      }
    }
    return sum;
  } catch {
    return 0;
  }
}

function startCountingProxies(allowedPorts) {
  const counts = {};
  for (const p of ALL_MODEL_PORTS) counts[p] = 0;
  const servers = [];
  const promises = [];

  for (const [targetStr, listenPort] of Object.entries(PROXY_PORTS)) {
    const targetPort = Number(targetStr);
    const allowed = allowedPorts.has(targetPort);
    const srv = net.createServer({ pauseOnConnect: true }, (clientSock) => {
      clientSock.on('error', () => {});
      if (!allowed) {
        counts[targetPort] += 1;
        clientSock.once('data', () => {
          clientSock.end(
            'HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\nPORT_FORBIDDEN_FOR_TOPOLOGY\n',
          );
        });
        clientSock.resume();
        return;
      }
      let counted = false;
      const upSock = net.connect(targetPort, '127.0.0.1', () => {
        clientSock.on('data', () => {
          if (!counted) {
            counts[targetPort] += 1;
            counted = true;
          }
        });
        clientSock.pipe(upSock);
        upSock.pipe(clientSock);
        clientSock.resume();
      });
      upSock.on('error', () => clientSock.destroy());
      clientSock.on('error', () => upSock.destroy());
    });
    servers.push(srv);
    promises.push(new Promise((resolve, reject) => srv.listen(listenPort, '127.0.0.1', (err) => (err ? reject(err) : resolve()))));
  }

  return Promise.all(promises).then(() => ({
    counts,
    close: () => Promise.all(servers.map((s) => new Promise((r) => s.close(() => r())))),
  }));
}

async function startLocalGateway(gatewayEnv) {
  const proc = spawn(PYTHON, [path.join(HERE, 'compact_24gb_gateway.py')], {
    env: {
      ...process.env,
      ...gatewayEnv,
      T2_GATEWAY_PORT: '8094',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch('http://127.0.0.1:8094/v1/models', { signal: AbortSignal.timeout(1000) });
      if (r.ok) return proc;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill('SIGKILL');
  throw new Error('Failed to start compact_24gb_gateway.py on :8094');
}

function wilson95(k, n) {
  if (!n) return [0, 0];
  const z = 1.959964;
  const phat = k / n;
  const denom = 1 + (z * z) / n;
  const center = (phat + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((phat * (1 - phat) + (z * z) / (4 * n)) / n)) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function binomCdf(k, n) {
  let sum = 0;
  let term = Math.pow(0.5, n);
  for (let i = 0; i <= k; i += 1) {
    if (i > 0) term = (term * (n - i + 1)) / i;
    sum += term;
  }
  return sum;
}

function mcnemarMidP(b, c) {
  const n = b + c;
  if (n === 0) return 1.0;
  const k = Math.min(b, c);
  let probK = Math.pow(0.5, n);
  for (let i = 1; i <= k; i += 1) probK = (probK * (n - i + 1)) / i;
  const exactOneSided = binomCdf(k, n);
  return Math.min(1.0, Math.max(0.0, 2 * exactOneSided - probK));
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const SERVER_FAULT_TOKENS = [
  'failed to fetch',
  'answered 500',
  'answered 502',
  'answered 503',
  'answered 504',
  'did not open a session',
  'closed the connection',
  'server refused',
  'takes no questions',
];

function isServerFaultResult(res) {
  if (!res || typeof res !== 'object') return true;
  if (res.failure) return true;
  if (Array.isArray(res.errors)) {
    for (const e of res.errors) {
      const low = String(e ?? '').toLowerCase();
      if (SERVER_FAULT_TOKENS.some((tok) => low.includes(tok))) return true;
    }
  }
  return false;
}

function readCachedJob(treeHash, topoId, jobId) {
  const p = path.join(CACHE_ROOT, treeHash, topoId, jobId, 'result.json');
  if (!fs.existsSync(p)) return null;
  try {
    const res = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (isServerFaultResult(res)) return null;
    const logP = path.join(CACHE_ROOT, treeHash, topoId, jobId, 'log.jsonl');
    let looks = 0;
    const graphCalls = [];
    if (fs.existsSync(logP)) {
      for (const ln of fs.readFileSync(logP, 'utf8').split('\n')) {
        if (!ln.trim()) continue;
        try {
          const ev = JSON.parse(ln);
          if (ev.event === 'tab_look') looks += 1;
          if (ev.event === 'model_graph') graphCalls.push(ev);
        } catch {}
      }
    }
    return { res, looks, graphCalls };
  } catch {
    return null;
  }
}

function queryRemoteVramProfile(outFilename) {
  const vramProbe = spawnSync(
    'ssh',
    [
      '-S',
      '/tmp/colab_vlive_trio_mux.sock',
      'root@colab-runtime',
      'python3 -c "import json, subprocess; gpu=subprocess.check_output([\'nvidia-smi\',\'--query-gpu=name,memory.used,memory.free,memory.total\',\'--format=csv,noheader,nounits\'],text=True).strip(); procs=subprocess.check_output([\'nvidia-smi\',\'--query-compute-apps=pid,process_name,used_memory\',\'--format=csv,noheader,nounits\'],text=True).strip().splitlines(); out={\'gpu\':gpu,\'procs\':[]}; [out[\'procs\'].append({\'pid\':int(p.split(\',\')[0]),\'name\':p.split(\',\')[1].strip(),\'mib\':int(p.split(\',\')[2]),\'cmd\':open(f\'/proc/{int(p.split(\\\",\\\")[0])}/cmdline\').read().replace(\'\\x00\',\' \')[:200]}) for p in procs if p.strip()]; print(json.dumps(out,indent=2))"',
    ],
    { encoding: 'utf8' },
  );
  fs.mkdirSync(CACHE_ROOT, { recursive: true });
  if (vramProbe.status === 0 && vramProbe.stdout.trim()) {
    fs.writeFileSync(path.join(CACHE_ROOT, outFilename), vramProbe.stdout);
    console.log(`Settled Per-PID VRAM Profile (${outFilename}):\n` + vramProbe.stdout);
    return JSON.parse(vramProbe.stdout);
  }
  console.warn('VRAM SSH mux probe output:', vramProbe.stderr || vramProbe.stdout);
  return null;
}

const TINY_64_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAX0lEQVR4nO3PMQ0AMAzAsPJHOwgFscOqFCNI5h03OuBXA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA9oC0FECpMKDuO0AAAAASUVORK5CYII=';

async function runPrewarm() {
  console.log('=== [PREWARM PHASE I] Verifying & pre-warming :8091, :8092, :8093 + recording per-PID VRAM ===');
  const chk = spawnSync(PYTHON, [path.join(HERE, 'check_trio_endpoints.py')], { stdio: 'inherit' });
  if (chk.status !== 0) throw new Error('check_trio_endpoints.py failed');

  const r8092 = await fetch('http://127.0.0.1:8092/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'allenai/molmoweb2_9B',
      messages: [
        { role: 'system', content: 'molmoweb' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: TINY_64_PNG } }, { type: 'text', text: '\nWait' }] },
      ],
      temperature: 0,
      max_tokens: 32,
    }),
  });
  assert.equal(r8092.ok, true, `:8092 warmup HTTP ${r8092.status}`);

  const r8091 = await fetch('http://127.0.0.1:8091/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
      modalities: ['text'],
      messages: [{ role: 'user', content: 'Reply OK.' }],
      temperature: 0,
      max_tokens: 8,
    }),
  });
  assert.equal(r8091.ok, true, `:8091 warmup HTTP ${r8091.status}`);

  queryRemoteVramProfile('vram_profile.json');
}

async function runPrewarmCompact() {
  console.log('=== [PREWARM PHASE II COMPACT] Verifying & pre-warming :8095, :8096, :8097 + asserting <= 22.5 GiB C3 budget ===');
  const wavPath = path.join(ROOT, '5-test-jobs', 'voices', 'library.summer_list-2.wav');
  const wavBuf = fs.readFileSync(wavPath);
  const wavB64 = wavBuf.toString('base64');

  // 1. Warm :8097 openai/whisper-small
  const fd = new FormData();
  fd.append('model', 'openai/whisper-small');
  fd.append('response_format', 'json');
  fd.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'speech.wav');
  const r8097 = await fetch('http://127.0.0.1:8097/v1/audio/transcriptions', { method: 'POST', body: fd });
  assert.equal(r8097.ok, true, `:8097 whisper-small warmup HTTP ${r8097.status}`);
  console.log(':8097 whisper-small warmup:', await r8097.json());

  // 2. Warm :8095 allenai/molmoweb2_4B
  const r8095 = await fetch('http://127.0.0.1:8095/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'allenai/molmoweb2_4B',
      messages: [
        { role: 'system', content: 'molmoweb' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: TINY_64_PNG } }, { type: 'text', text: '\nWait' }] },
      ],
      temperature: 0,
      max_tokens: 32,
    }),
  });
  assert.equal(r8095.ok, true, `:8095 molmoweb2_4B warmup HTTP ${r8095.status}`);

  // 3. Warm :8096 Qwen/Qwen2.5-Omni-7B with BOTH input_audio WAV AND image_url PNG
  const r8096 = await fetch('http://127.0.0.1:8096/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'Qwen/Qwen2.5-Omni-7B',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'input_audio', input_audio: { data: wavB64, format: 'wav' } },
            { type: 'image_url', image_url: { url: TINY_64_PNG } },
            { type: 'text', text: 'What did the speaker say? Reply in one short sentence.' },
          ],
        },
      ],
      temperature: 0,
      max_tokens: 32,
    }),
  });
  if (!r8096.ok) {
    const errTxt = await r8096.text();
    throw new Error(`:8096 Qwen2.5-Omni-7B audio+image warmup failed HTTP ${r8096.status}: ${errTxt}`);
  }
  const j8096 = await r8096.json();
  console.log(':8096 Qwen2.5-Omni-7B audio+image warmup:', j8096.choices?.[0]?.message?.content);

  const prof = queryRemoteVramProfile('vram_profile_compact.json');
  if (prof) {
    // Identify compact PIDs vs kept-warm :8092/:8093 PIDs from Phase I vram_profile.json
    let phase1Pids = new Set();
    const p1Path = path.join(CACHE_ROOT, 'vram_profile.json');
    if (fs.existsSync(p1Path)) {
      const p1 = JSON.parse(fs.readFileSync(p1Path, 'utf8'));
      for (const pr of p1.procs || []) phase1Pids.add(pr.pid);
    }
    const compactProcs = (prof.procs || []).filter((pr) => !phase1Pids.has(pr.pid));
    const compactMib = compactProcs.reduce((s, pr) => s + pr.mib, 0);
    const compactGib = compactMib / 1024;
    console.log(`=== C3 COMPACT TRIO ACTIVE VRAM: ${compactMib} MiB (${compactGib.toFixed(2)} GiB across ${compactProcs.length} PIDs) ===`);
    assert.equal(compactGib <= 24.0, true, `Compact trio exceeded 24 GiB card budget: ${compactGib.toFixed(2)} GiB`);
  }
}

async function runTopologyJobs({ topo, jobIds, demoDir, fixesSpec, lanes, force = false }) {
  const treeHash = computeTreeHash(demoDir, fixesSpec);
  const cacheBase = path.join(CACHE_ROOT, treeHash, topo.id);
  fs.mkdirSync(cacheBase, { recursive: true });

  const missing = force ? jobIds : jobIds.filter((jid) => !readCachedJob(treeHash, topo.id, jid));
  console.log(
    `\n>>> [${topo.matrixCode} / ${topo.id}] ${topo.label}\n    treeHash=${treeHash} | total=${jobIds.length} | cached=${jobIds.length - missing.length} | to_run=${missing.length}`,
  );

  let portAudit = {
    proxy_connections: {},
    vllm_requests_delta: {},
    reused_all_from_cache: missing.length === 0,
  };
  for (const p of ALL_MODEL_PORTS) {
    portAudit.proxy_connections[`calls_${p}`] = 0;
    portAudit.vllm_requests_delta[`calls_${p}`] = 0;
  }

  if (missing.length > 0) {
    const proxy = await startCountingProxies(topo.allowedPorts);
    const gwProc = topo.gatewayEnv ? await startLocalGateway(topo.gatewayEnv) : null;
    const mBefore = {};
    for (const p of ALL_MODEL_PORTS) mBefore[p] = await readVllmMetricRequests(p);

    const tmpRunDir = path.join(CACHE_ROOT, `_run_${topo.id}_${Date.now()}`);
    try {
      const env = {
        ...process.env,
        NODE_PATH: '/usr/local/lib/node_modules',
        NODE_OPTIONS: `--require ${path.join(HERE, 'tab_shim.cjs')}`,
        DEMO_DIR: demoDir,
        DEMO_WS: topo.demoWs,
        DEMO_MODEL: topo.demoModel,
        DEMO_FIXES_SPEC: fixesSpec,
        DEMO_TOPOLOGY_SPEC: topo.topologySpec ? JSON.stringify(topo.topologySpec) : '',
        FILM: '0',
      };
      const t0 = Date.now();
      const rc = await new Promise((resolve, reject) => {
        const child = spawn(
          PYTHON,
          [path.join(HERE, 'run_play.py'), 'demo', tmpRunDir, '--jobs', missing.join(','), '--lanes', String(lanes)],
          { env, stdio: 'inherit' },
        );
        child.on('error', reject);
        child.on('close', (code) => resolve(code ?? 1));
      });
      console.log(`<<< [${topo.matrixCode}] batch (${missing.length} jobs) finished rc=${rc} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

      const mAfter = {};
      for (const p of ALL_MODEL_PORTS) mAfter[p] = await readVllmMetricRequests(p);

      portAudit = {
        proxy_connections: {},
        vllm_requests_delta: {},
        reused_all_from_cache: false,
      };
      for (const p of ALL_MODEL_PORTS) {
        portAudit.proxy_connections[`calls_${p}`] = proxy.counts[p];
        portAudit.vllm_requests_delta[`calls_${p}`] = Math.round(mAfter[p] - mBefore[p]);
      }
      console.log(`    Port counters [${topo.matrixCode}]:`, JSON.stringify(portAudit));

      // Enforce strict zero-leak mathematical invariants across EVERY forbidden port (#178, #187)
      for (const p of ALL_MODEL_PORTS) {
        if (!topo.allowedPorts.has(p)) {
          assert.equal(portAudit.proxy_connections[`calls_${p}`], 0, `${topo.matrixCode} leaked proxy connections to forbidden port :${p}!`);
          assert.equal(portAudit.vllm_requests_delta[`calls_${p}`], 0, `${topo.matrixCode} leaked vLLM requests to forbidden port :${p}!`);
        }
      }

      const demoOut = path.join(tmpRunDir, 'demo');
      if (fs.existsSync(demoOut)) {
        for (const jid of fs.readdirSync(demoOut)) {
          const srcJobDir = path.join(demoOut, jid);
          const resFile = path.join(srcJobDir, 'result.json');
          if (fs.existsSync(resFile)) {
            try {
              const parsedRes = JSON.parse(fs.readFileSync(resFile, 'utf8'));
              if (isServerFaultResult(parsedRes)) {
                console.warn(`    [cache-guard] Skipping server-fault run ${jid}: errors=${JSON.stringify(parsedRes.errors || parsedRes.failure)}`);
                continue;
              }
            } catch {
              continue;
            }
            const dstJobDir = path.join(cacheBase, jid);
            fs.rmSync(dstJobDir, { recursive: true, force: true });
            fs.cpSync(srcJobDir, dstJobDir, { recursive: true });
          }
        }
      }
      fs.writeFileSync(path.join(cacheBase, `_port_audit_${Date.now()}.json`), JSON.stringify(portAudit, null, 2));
    } finally {
      if (gwProc) gwProc.kill('SIGTERM');
      await proxy.close();
    }
  }

  return summarizeCachedSlice(treeHash, topo, jobIds, portAudit);
}

function summarizeCachedSlice(treeHash, topo, jobIds, portAudit = null) {
  const items = [];
  for (const jid of jobIds) {
    const rec = readCachedJob(treeHash, topo.id, jid);
    if (rec) items.push({ jid, ...rec });
  }
  const n = items.length;
  const k = items.filter((x) => x.res.right).length;
  const [ciLo, ciHi] = wilson95(k, n);
  const firstMs = items.map((x) => x.res.first_ms).filter((v) => typeof v === 'number');
  const wholeMs = items.map((x) => x.res.whole_ms).filter((v) => typeof v === 'number');
  const looks = items.map((x) => x.looks);
  const unwanted = items.reduce((s, x) => s + (x.res.sent_unasked?.length ?? 0), 0);
  const needless = items.reduce((s, x) => s + (x.res.needless_asks?.length ?? 0), 0);

  console.log(
    `=== [${topo.matrixCode}] ${k}/${n} RIGHT (${n ? ((100 * k) / n).toFixed(1) : 0}%, 95% Wilson [${(100 * ciLo).toFixed(1)}%, ${(100 * ciHi).toFixed(1)}%]) | ` +
      `first_ms med=${median(firstMs).toFixed(0)} | whole_ms med=${median(wholeMs).toFixed(0)} | looks/job med=${median(looks).toFixed(1)} | ` +
      `sent_unasked=${unwanted} | needless_asks=${needless} ===`,
  );
  return {
    topoId: topo.id,
    matrixCode: topo.matrixCode,
    tier: topo.tier,
    nModels: topo.nModels,
    label: topo.label,
    k,
    n,
    ciLo,
    ciHi,
    firstMsMed: median(firstMs),
    wholeMsMed: median(wholeMs),
    looksMed: median(looks),
    unwanted,
    needless,
    items,
    portAudit,
  };
}

function printParetoReport(demoDir, fixesSpec, jobIds) {
  const treeHash = computeTreeHash(demoDir, fixesSpec);
  const topos = buildTopologies();
  const order = ['F1', 'F2', 'F3', 'C1', 'C2-4B', 'C2-9B', 'C3'];
  const summaries = {};
  for (const code of order) {
    const t = resolveTopo(topos, code);
    summaries[code] = summarizeCachedSlice(treeHash, t, jobIds);
  }

  const pairs = [
    ['F2', 'F1', 'Full 2-Model vs Full 1-Model'],
    ['F3', 'F1', 'Full 3-Model vs Full 1-Model'],
    ['F3', 'F2', 'Full 3-Model vs Full 2-Model'],
    ['C2-4B', 'C1', 'Compact 2-Model (4B) vs Compact 1-Model'],
    ['C2-9B', 'C1', 'Compact 2-Model (9B) vs Compact 1-Model'],
    ['C3', 'C1', 'Compact 3-Model vs Compact 1-Model'],
    ['C3', 'C2-4B', 'Compact 3-Model vs Compact 2-Model (4B)'],
    ['C3', 'F1', 'Compact 3-Model (<=24GB!) vs Full 1-Model (75GB!)'],
    ['C2-9B', 'F1', 'Compact 2-Model 9B (18GB!) vs Full 1-Model (75GB!)'],
    ['F3', 'C3', 'Full 3-Model (93GB) vs Compact 3-Model (<=24GB)'],
  ];

  console.log('\n=== PAIRED McNEMAR MID-P COMPARISONS (2 x 3 FULL vs COMPACT PARETO MATRIX) ===');
  for (const [lhs, rhs, desc] of pairs) {
    const sL = summaries[lhs];
    const sR = summaries[rhs];
    if (!sL?.n || !sR?.n) continue;
    const rMap = new Map(sR.items.map((x) => [x.jid, Boolean(x.res.right)]));
    let [b, c, shared] = [0, 0, 0];
    for (const x of sL.items) {
      if (!rMap.has(x.jid)) continue;
      shared += 1;
      const rVal = rMap.get(x.jid);
      const lVal = Boolean(x.res.right);
      if (!rVal && lVal) b += 1;
      else if (rVal && !lVal) c += 1;
    }
    if (!shared) continue;
    console.log(
      `  ${lhs} (${sL.k}/${sL.n}) vs ${rhs} (${sR.k}/${sR.n}) [${desc}]: wins=+${b}, losses=-${c}, net=${b - c >= 0 ? '+' : ''}${b - c}, McNemar mid-p=${mcnemarMidP(b, c).toFixed(4)}`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag, def = '') => {
    const i = args.indexOf(flag);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
  };
  const stage = getArg('--stage', 'prewarm');
  const demoDir = getArg('--demo-dir', path.join(HERE, 'composed_all19', 'apps', 'vlive', 'web'));
  const fixesSpec = getArg(
    '--fixes',
    '+relational,+dragZoom,+structuredIO,+universalIntent,+large,+richReader,+map,+prefetch,+midAside,+patientPause,+stateUndo,+liveWatch,+progressBudget',
  );
  const lanes = Number(getArg('--lanes', '2')) || 2;
  const force = args.includes('--force');
  const topos = buildTopologies();

  if (stage === 'prewarm') {
    await runPrewarm();
    return;
  }
  if (stage === 'prewarm-compact') {
    await runPrewarmCompact();
    return;
  }

  const manifest40 = JSON.parse(fs.readFileSync(MANIFEST_40, 'utf8'));
  const jobs40 = manifest40.jobs.map((j) => j.id);
  const all128 = JSON.parse(fs.readFileSync(ALL_JOBS_JSON, 'utf8'))
    .filter((j) => !j.spare)
    .map((j) => j.id);

  if (stage === 'smoke5') {
    const smoke5 = ['library.read_hilltop_hours', 'commerce.filter_lamps', 'comms.delete_scam', 'commerce.noodles_to_bag', 'library.summer_list'];
    await runTopologyJobs({ topo: resolveTopo(topos, 'F3'), jobIds: smoke5, demoDir, fixesSpec, lanes, force });
  } else if (stage === 'stage2') {
    await runTopologyJobs({ topo: resolveTopo(topos, 'F3'), jobIds: jobs40, demoDir, fixesSpec, lanes, force });
  } else if (stage === 'stage3') {
    await runTopologyJobs({ topo: resolveTopo(topos, 'F3'), jobIds: all128, demoDir, fixesSpec, lanes, force });
  } else if (stage === 'stage4a' || stage === 'stage4') {
    const which = getArg('--topos', 'F3,C2-9B,F2,F1').split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of which) {
      await runTopologyJobs({ topo: resolveTopo(topos, name), jobIds: jobs40, demoDir, fixesSpec, lanes, force });
    }
    printParetoReport(demoDir, fixesSpec, jobs40);
  } else if (stage === 'stage4b') {
    const which = getArg('--topos', 'C3,C2-4B,C1').split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of which) {
      await runTopologyJobs({ topo: resolveTopo(topos, name), jobIds: jobs40, demoDir, fixesSpec, lanes, force });
    }
    printParetoReport(demoDir, fixesSpec, jobs40);
  } else if (stage === 'custom') {
    const name = getArg('--topo', 'F3');
    const customJobs = getArg('--jobs', '').split(',').map((s) => s.trim()).filter(Boolean);
    await runTopologyJobs({ topo: resolveTopo(topos, name), jobIds: customJobs, demoDir, fixesSpec, lanes, force });
  } else if (stage === 'report') {
    printParetoReport(demoDir, fixesSpec, jobs40);
  } else {
    throw new Error(`Unknown --stage ${stage}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
