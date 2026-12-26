// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// How Qwen3-Omni is told what it can call, and what a call looks like when it makes one.

const KIND_OF_REQUEST = 'Say what kind of request the user made.';

export function toolOf({ name = 'request', does = KIND_OF_REQUEST, kinds, times, heard }) {
  const all = Object.keys(kinds).map((kind) => `"${kind}"`);
  const meanings = Object.entries(kinds).map(([kind, meaning]) => `${kind}: ${meaning}`);
  const first = heard ? `"heard": {"type": "string", "description": "${heard}"}, ` : '';
  return (
    `{"type": "function", "function": {"name": "${name}", "description": "${does}", ` +
    `"parameters": {"type": "object", "required": [${heard ? '"heard", ' : ''}"kind"], "properties": ` +
    `{${first}"kind": {"type": "string", "enum": [${all.join(', ')}], "description": "${meanings.join(' ')}"}` +
    `${times ? `, "times": {"type": "integer", "description": "${times}"}` : ''}}}}}`
  );
}

// Without this the model sometimes answers with only the word, or with a sentence of its own.
export const answers = ({ name = 'request', kinds, heard }) =>
  `<tool_call>\\n\\{"name": "${name}", "arguments": \\{${heard ? '"heard": "[^"\\\\\\n]{0,200}", ' : ''}"kind": "` +
  `(${Object.keys(kinds).join('|')})"\\}\\}\\n</tool_call>`;

export const tools = (tool) => `

# Tools

You may call one or more functions to assist with the user query.

You are provided with function signatures within <tools></tools> XML tags:
<tools>
${tool}
</tools>

For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:
<tool_call>
{"name": <function-name>, "arguments": <args-json-object>}
</tool_call>`;

// JSON with a space after every comma and colon, as in the prompts that the model was trained on.
const spaced = (value) => JSON.stringify(value, null, 1).replace(/,\n\s*/g, ', ').replace(/\n\s*/g, '');

export const functionTool = (name, description, properties) =>
  spaced({
    type: 'function',
    function: { name, description, parameters: { type: 'object', required: Object.keys(properties), properties } },
  });

// Qwen3-Omni answers with the call or with its arguments alone. Anything else throws.
export function argumentsOf(text) {
  const answer = JSON.parse(text.replace(/<\/?tool_call>/g, ''));
  return answer.arguments ?? answer;
}

export function parseCall(text, name) {
  const calls = [...(text ?? '').matchAll(/<tool_call>\s*(\{.*?\})\s*<\/tool_call>/gs)];
  try {
    const call = calls.length === 1 ? JSON.parse(calls[0][1]) : null;
    return (call?.name === name && call.arguments) || {};
  } catch {
    return {};
  }
}

// The examples of a question, each with what it is and, if others talk, with who does.
export const listed = (examples, between) =>
  examples.map(([said, kind, scene]) => `"${said}"${scene ? ` ${scene}` : ''} is ${kind}`).join(between);
