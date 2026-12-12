export type FrameBox = { frameWidth: number; frameHeight: number; scale: number; boxHeight: number };

/**
 * A page laid out at `width`: the frame's own size, its scale, and the height it takes on screen.
 * `availableHeight: null` means a card, a number a screen that the frame fills. A page without a width is sized by
 * Paseo's frame itself.
 */
export function frameBox(input: { width: number; availableWidth: number; availableHeight: number | null }): FrameBox {
  const { width, availableWidth, availableHeight } = input;
  const card = availableHeight === null;
  const fit = availableWidth / width;
  // A card only scales down, and lays a narrower page out at its own width so no strip of it stays empty; a screen
  // fills its width both ways.
  const frameWidth = card ? Math.max(width, availableWidth) : width;
  const scale = card ? Math.min(1, fit) : fit;
  const frameHeight = availableHeight !== null ? availableHeight / scale : (frameWidth * 10) / 16;
  return { frameWidth, frameHeight, scale, boxHeight: frameHeight * scale };
}

/** The screen's `width` param: screen params are strings from its URL, `""` for none. */
export function parseWidth(value: string | undefined): number | null {
  const width = Number(value);
  return /^[1-9]\d*$/.test(value ?? "") && Number.isSafeInteger(width) ? width : null;
}
