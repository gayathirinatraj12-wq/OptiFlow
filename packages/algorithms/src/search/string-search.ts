/**
 * Substring search comparison implementations (PRD FR-15, Lab). These exist to benchmark
 * against each other; production search uses database indexes.
 * Each returns every start index of `pattern` in `text` (overlapping matches included).
 */

export function naiveSearch(text: string, pattern: string): number[] {
  const out: number[] = [];
  if (pattern.length === 0) return out;
  for (let i = 0; i + pattern.length <= text.length; i++) {
    let j = 0;
    while (j < pattern.length && text.charCodeAt(i + j) === pattern.charCodeAt(j)) j++;
    if (j === pattern.length) out.push(i);
  }
  return out;
}

/** Knuth–Morris–Pratt: O(n + m) using the longest proper prefix-suffix table. */
export function kmpSearch(text: string, pattern: string): number[] {
  const m = pattern.length;
  const out: number[] = [];
  if (m === 0) return out;
  const lps = new Int32Array(m);
  for (let i = 1, len = 0; i < m; ) {
    if (pattern.charCodeAt(i) === pattern.charCodeAt(len)) lps[i++] = ++len;
    else if (len > 0) len = lps[len - 1]!;
    else lps[i++] = 0;
  }
  for (let i = 0, j = 0; i < text.length; ) {
    if (text.charCodeAt(i) === pattern.charCodeAt(j)) {
      i++;
      j++;
      if (j === m) {
        out.push(i - m);
        j = lps[j - 1]!;
      }
    } else if (j > 0) j = lps[j - 1]!;
    else i++;
  }
  return out;
}

const MOD = 1_000_000_007;
const BASE = 131;

/**
 * Rabin–Karp rolling hash: expected O(n + m), worst O(n·m). Hash hits are verified
 * character by character, so results are always exact.
 */
export function rabinKarpSearch(text: string, pattern: string): number[] {
  const n = text.length;
  const m = pattern.length;
  const out: number[] = [];
  if (m === 0 || m > n) return out;
  // All intermediate products stay below 2^53: MOD·BASE ≈ 1.3e11.
  let high = 1;
  for (let i = 1; i < m; i++) high = (high * BASE) % MOD;
  let hp = 0;
  let ht = 0;
  for (let i = 0; i < m; i++) {
    hp = (hp * BASE + pattern.charCodeAt(i)) % MOD;
    ht = (ht * BASE + text.charCodeAt(i)) % MOD;
  }
  for (let i = 0; ; i++) {
    if (hp === ht && text.startsWith(pattern, i)) out.push(i);
    if (i + m >= n) break;
    ht = (ht - ((text.charCodeAt(i) * high) % MOD) + MOD) % MOD;
    ht = (ht * BASE + text.charCodeAt(i + m)) % MOD;
  }
  return out;
}
