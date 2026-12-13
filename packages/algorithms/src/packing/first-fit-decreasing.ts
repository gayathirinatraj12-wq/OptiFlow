export interface PackItem {
  weight: number;
  volume: number;
}

export interface PackBin {
  weightCap: number;
  volumeCap: number;
}

export interface PackResult {
  /** Bin index per item, or -1 when it could not be placed. */
  binOf: Int32Array;
  weightLoad: Float64Array;
  volumeLoad: Float64Array;
  unplaced: number[];
}

/**
 * First-fit decreasing over two capacity dimensions (PRD FR-10 baseline): O(n log n + n·b).
 * Items are sorted by their dominant share of the largest bin, then each goes into the first
 * bin with room. `eligible(item, bin)` handles heterogeneous fleets (equipment, depot, …).
 */
export function firstFitDecreasing(
  items: readonly PackItem[],
  bins: readonly PackBin[],
  eligible: (item: number, bin: number) => boolean = () => true,
): PackResult {
  const maxW = Math.max(1, ...bins.map((b) => b.weightCap));
  const maxV = Math.max(1, ...bins.map((b) => b.volumeCap));
  const order = items
    .map((it, i) => ({ i, key: Math.max(it.weight / maxW, it.volume / maxV) }))
    .sort((a, b) => b.key - a.key || a.i - b.i)
    .map((x) => x.i);
  const binOf = new Int32Array(items.length).fill(-1);
  const weightLoad = new Float64Array(bins.length);
  const volumeLoad = new Float64Array(bins.length);
  const unplaced: number[] = [];
  for (const i of order) {
    const it = items[i]!;
    let placed = false;
    for (let b = 0; b < bins.length; b++) {
      const bin = bins[b]!;
      if (
        weightLoad[b]! + it.weight <= bin.weightCap &&
        volumeLoad[b]! + it.volume <= bin.volumeCap &&
        eligible(i, b)
      ) {
        binOf[i] = b;
        weightLoad[b] = weightLoad[b]! + it.weight;
        volumeLoad[b] = volumeLoad[b]! + it.volume;
        placed = true;
        break;
      }
    }
    if (!placed) unplaced.push(i);
  }
  return { binOf, weightLoad, volumeLoad, unplaced };
}
