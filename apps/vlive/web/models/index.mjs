// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

export const canonicalizePointStep = (s) => s;
const [adapterCapabilities, asPlan, getRoleAdapter, isOpSupported, listRoleAdapters, markDragDecoderInstalled, registerRoleAdapter] = [() => ({}), (p) => p, () => null, () => true, () => [], () => {}, () => {}];

// Single model-selection entry point for the entire application.
// No file outside `models/` may import a specific model subfolder directly.
import * as qwenCalls from './qwen_omni/calls.mjs';
import {
  buildEscalationTopology, buildTurnIntentRequest, classifyFastUtterance, createEscalationNode,
  DEFAULT_ASR_MODEL, encodePcm16Wav, fastAsr, shouldEscalatePlan, TURN_INTENT_SCHEMA,
  turnIntentToIntentIR, wavToBase64,
} from './fast_asr.mjs';
registerRoleAdapter('fast_asr', fastAsr);
export {
  buildEscalationTopology, buildTurnIntentRequest, classifyFastUtterance, createEscalationNode,
  DEFAULT_ASR_MODEL, encodePcm16Wav, fastAsr, shouldEscalatePlan, TURN_INTENT_SCHEMA,
  turnIntentToIntentIR, wavToBase64,
};
import { minicpmO } from './minicpm_o.mjs';
import { DEFAULT_MINICPM_MODEL, isMiniCpmModelId, parseMiniCpmXmlToolCall, stripThinkingBlocks } from './minicpm_o.mjs';
import * as qwenWords from './qwen_omni/index.mjs';
import { createRequestBuilder } from './request.mjs';

export const DEFAULT_QWEN_MODEL = 'Qwen/Qwen3-Omni-30B-A3B-Instruct';
export { DEFAULT_MINICPM_MODEL, isMiniCpmModelId, parseMiniCpmXmlToolCall, stripThinkingBlocks };

const qwenOmni = {
  id: 'qwen_omni',
  label: 'Qwen3-Omni (vLLM-Omni)',
  calls: qwenCalls,
  capabilities: { nativeTools: false, structuredJson: true, continueFinalMessage: true, logprobs: true, duplexTools: true },
  words: qwenWords,
};

const REGISTRY = new Map([[qwenOmni.id, qwenOmni], [minicpmO.id, minicpmO]]);
let current = qwenOmni;

export const listModels = () => [...REGISTRY.values()].map(({ id, label, capabilities }) => ({ id, label, capabilities }));
export const activeModel = () => current;
export function modelFor(id) {
  const adapter = REGISTRY.get(id);
  if (!adapter) throw new Error(`Unknown model adapter: ${id}`);
  return { adapter, argumentsOf: adapter.calls.argumentsOf, ...createRequestBuilder(adapter.calls, adapter.capabilities) };
}
export function registerModel(id, adapter) {
  REGISTRY.set(id, { id, ...adapter, words: { ...qwenWords, ...adapter.words } });
}

export let { argumentsOf } = qwenCalls;
export let { requestQuestion, question, parseRequest, leadsOf } = createRequestBuilder(qwenCalls, qwenOmni.capabilities);
export let {
  agreement, agreeing, askEachDone, askMade, askPairs, askWhere, askWhichIsTrue, begun, belonging, belongingNews,
  BLOCKS_QUESTION, changing, clicking, COLOUR_QUESTION, computer, dictating, doing, drawings, entering, examples,
  finishing, halting, joined, listing, live, moments, nicknamed, pointing, practice, reallyStopping, recalling,
  recallingAgain, reply, replying, rules, sending, stopping, tables, talk, tell, transcribing, translating,
  whichParts, writeDown,
} = qwenWords;

export function selectModel(id) {
  const built = modelFor(id);
  current = built.adapter;
  ({ argumentsOf, requestQuestion, question, parseRequest, leadsOf } = built);
  ({
    agreement, agreeing, askEachDone, askMade, askPairs, askWhere, askWhichIsTrue, begun, belonging, belongingNews,
    BLOCKS_QUESTION, changing, clicking, COLOUR_QUESTION, computer, dictating, doing, drawings, entering, examples,
    finishing, halting, joined, listing, live, moments, nicknamed, pointing, practice, reallyStopping, recalling,
    recallingAgain, reply, replying, rules, sending, stopping, tables, talk, tell, transcribing, translating,
    whichParts, writeDown,
  } = current.words);
  return current;
}

export function inferAdapterForModel(modelId) {
  const low = String(modelId ?? '').trim().toLowerCase();
  if (!low) return '';
  if (low.includes('minicpm')) return 'minicpm_o';
  if (low.includes('molmo')) return 'molmoweb2';
  if (low.includes('whisper')) return 'fast_asr';
  if (low.includes('qwen')) return 'qwen_omni';
  return '';
}

export function resolveAdapterForModel(modelId) {
  const id = inferAdapterForModel(modelId);
  return (id && REGISTRY.get(id)) || current;
}

export function syncModelAdapterControls(modelEl, adapterEl) {
  const syncFromModel = () => {
    const id = inferAdapterForModel(modelEl?.value);
    if (!id || !REGISTRY.has(id)) return;
    if (adapterEl && (!adapterEl.options?.length || adapterEl.options.some?.((o) => o.value === id) || [...(adapterEl.options ?? [])].some((o) => o.value === id))) {
      adapterEl.value = id;
    }
    if (current.id !== id) selectModel(id);
  };
  const syncFromAdapter = () => {
    const id = adapterEl?.value || '';
    if (!id) return;
    const curVal = String(modelEl?.value ?? '').trim();
    if (modelEl && id === 'minicpm_o' && (!curVal || curVal === DEFAULT_QWEN_MODEL)) modelEl.value = DEFAULT_MINICPM_MODEL;
    else if (modelEl && id === 'qwen_omni' && (!curVal || curVal === DEFAULT_MINICPM_MODEL)) modelEl.value = DEFAULT_QWEN_MODEL;
    if (REGISTRY.has(id)) selectModel(id);
  };
  adapterEl?.addEventListener?.('change', syncFromAdapter);
  for (const ev of ['input', 'change']) modelEl?.addEventListener?.(ev, syncFromModel);
  syncFromModel();
}

export * from './qwen_omni/index.mjs';
