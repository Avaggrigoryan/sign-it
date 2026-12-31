type Box = { xPct: number; yPct: number; widthPct: number; heightPct: number };

export type SnapResult = {
  xPct: number;
  yPct: number;
  /** Guide lines to draw, as page fractions */
  guides: { x: number[]; y: number[] };
};

function bestShift(edges: number[], candidates: number[], threshold: number): { shift: number; line: number } | null {
  let best: { shift: number; line: number } | null = null;
  for (const edge of edges) {
    for (const c of candidates) {
      const shift = c - edge;
      if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, line: c };
    }
  }
  return best;
}

/**
 * Snaps a moving box's edges and centre to the page's edges and centre and
 * to the edges and centres of other boxes on the page, when within the
 * threshold (given as page fractions per axis).
 */
export function snapBox(moving: Box, others: Box[], thresholdX: number, thresholdY: number): SnapResult {
  const xs = [0, 0.5, 1];
  const ys = [0, 0.5, 1];
  for (const o of others) {
    xs.push(o.xPct, o.xPct + o.widthPct / 2, o.xPct + o.widthPct);
    ys.push(o.yPct, o.yPct + o.heightPct / 2, o.yPct + o.heightPct);
  }
  const { xPct, yPct, widthPct: w, heightPct: h } = moving;
  const sx = bestShift([xPct, xPct + w / 2, xPct + w], xs, thresholdX);
  const sy = bestShift([yPct, yPct + h / 2, yPct + h], ys, thresholdY);
  return {
    xPct: xPct + (sx?.shift ?? 0),
    yPct: yPct + (sy?.shift ?? 0),
    guides: { x: sx ? [sx.line] : [], y: sy ? [sy.line] : [] },
  };
}
