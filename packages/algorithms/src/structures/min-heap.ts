/**
 * Binary min-heap keyed by a numeric priority (PRD §08: O(log n) push/pop).
 *
 * Priorities and values live in parallel arrays, which avoids allocating an object per entry
 * in hot loops such as Dijkstra. Ties are broken by insertion order, so results are
 * deterministic. For a max-heap, push negated priorities.
 *
 * There is no decrease-key: shortest-path code pushes a fresh entry and skips stale ones on pop
 * ("lazy deletion"), which keeps the same O((V + E) log V) bound with a simpler structure.
 */
export class MinHeap<T> {
  private keys: number[] = [];
  private seqs: number[] = [];
  private vals: T[] = [];
  private counter = 0;

  get size(): number {
    return this.keys.length;
  }

  isEmpty(): boolean {
    return this.keys.length === 0;
  }

  push(priority: number, value: T): void {
    if (Number.isNaN(priority)) throw new RangeError('Heap priority must not be NaN');
    this.keys.push(priority);
    this.seqs.push(this.counter++);
    this.vals.push(value);
    this.siftUp(this.keys.length - 1);
  }

  peekPriority(): number | undefined {
    return this.keys[0];
  }

  peek(): T | undefined {
    return this.vals[0];
  }

  /** Removes and returns the minimum entry, or undefined when empty. */
  pop(): { priority: number; value: T } | undefined {
    const n = this.keys.length;
    if (n === 0) return undefined;
    const priority = this.keys[0]!;
    const value = this.vals[0]!;
    const lastKey = this.keys.pop()!;
    const lastSeq = this.seqs.pop()!;
    const lastVal = this.vals.pop()!;
    if (n > 1) {
      this.keys[0] = lastKey;
      this.seqs[0] = lastSeq;
      this.vals[0] = lastVal;
      this.siftDown(0);
    }
    return { priority, value };
  }

  clear(): void {
    this.keys = [];
    this.seqs = [];
    this.vals = [];
  }

  private less(i: number, j: number): boolean {
    const ki = this.keys[i]!;
    const kj = this.keys[j]!;
    return ki < kj || (ki === kj && this.seqs[i]! < this.seqs[j]!);
  }

  private swap(i: number, j: number): void {
    const k = this.keys[i]!;
    this.keys[i] = this.keys[j]!;
    this.keys[j] = k;
    const s = this.seqs[i]!;
    this.seqs[i] = this.seqs[j]!;
    this.seqs[j] = s;
    const v = this.vals[i]!;
    this.vals[i] = this.vals[j]!;
    this.vals[j] = v;
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private siftDown(i: number): void {
    const n = this.keys.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let smallest = i;
      if (l < n && this.less(l, smallest)) smallest = l;
      if (r < n && this.less(r, smallest)) smallest = r;
      if (smallest === i) return;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  /** Test helper: verifies the heap property for every parent/child pair. */
  checkInvariant(): boolean {
    for (let i = 1; i < this.keys.length; i++) {
      if (this.less(i, (i - 1) >> 1)) return false;
    }
    return true;
  }
}
