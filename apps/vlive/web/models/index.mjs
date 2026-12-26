// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Single model-selection entry point for the entire application.
// No file outside `models/` may import a specific model subfolder directly.
import * as qwenCalls from './qwen_omni/calls.mjs';
import { createRequestBuilder } from './request.mjs';

// ---- Transport & wire-format request builders (bound to the active model's tool-calling format)
//
export const { argumentsOf } = qwenCalls;
export const { requestQuestion, question, parseRequest, leadsOf } = createRequestBuilder(qwenCalls);
//
// (end of transport & wire-format builders)

// ---- Active model phrasebook exports (prompts, examples, tool schemas, and answer parsers)
//
export * from './qwen_omni/index.mjs';
