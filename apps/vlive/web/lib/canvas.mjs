// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Shared canvas dimensions, palette, and 2D drawing primitives for canvas-based tasks.

export const WIDTH = 640;
export const HEIGHT = 480;
export const MARGIN = 40;
export const BOX_HEIGHT = 46;
export const BLUE = 'rgb(40, 90, 230)';
export const RED = 'rgb(190, 30, 30)';
export const INK = 'rgb(30, 34, 42)';
export const LINE = 'rgb(140, 146, 158)';
export const PAPER = 'rgb(245, 245, 245)';
export const WHITE = 'rgb(255, 255, 255)';

export const boxAt = (boxes, x, y) =>
  boxes.find((box) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + BOX_HEIGHT);

export function write(context, text, x, y, font, colour = INK) {
  context.font = font;
  context.fillStyle = colour;
  context.textBaseline = 'middle';
  context.fillText(text, x, y, WIDTH - x - MARGIN);
}

export function panel(context, { x, y, width, height = BOX_HEIGHT }, fill, border = fill, lineWidth = 2) {
  context.fillStyle = fill;
  context.fillRect(x, y, width, height);
  context.strokeStyle = border;
  context.lineWidth = lineWidth;
  context.strokeRect(x, y, width, height);
}
