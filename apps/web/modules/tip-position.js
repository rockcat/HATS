// ── Where to put a popup beside the pointer ────────────────────────────────────

const GAP = 14;    // between the pointer and the popup
const MARGIN = 8;  // kept clear at the window's edges

/**
 * Place a w×h popup to the right of the pointer, or to its left when there is
 * no room, and keep it inside the vw×vh window.
 */
export function tipPosition(x, y, w, h, vw, vh) {
  let left = x + GAP;
  if (left + w > vw - MARGIN) left = x - GAP - w;
  left = Math.max(MARGIN, Math.min(left, vw - MARGIN - w));
  const top = Math.max(MARGIN, Math.min(y - 60, vh - MARGIN - h));
  return { left, top };
}
