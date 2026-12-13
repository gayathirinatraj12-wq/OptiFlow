import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { kmpSearch, naiveSearch, rabinKarpSearch } from './string-search.js';

describe('substring search (FR-15, Lab)', () => {
  it('KMP and Rabin–Karp agree with the naive scan (property)', () => {
    const alphabet = fc.constantFrom('a', 'b', 'c');
    fc.assert(
      fc.property(
        fc.array(alphabet, { maxLength: 200 }).map((a) => a.join('')),
        fc.array(alphabet, { minLength: 1, maxLength: 5 }).map((a) => a.join('')),
        (text, pattern) => {
          const expected = naiveSearch(text, pattern);
          expect(kmpSearch(text, pattern)).toEqual(expected);
          expect(rabinKarpSearch(text, pattern)).toEqual(expected);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('finds overlapping matches and handles edge cases', () => {
    expect(kmpSearch('aaaa', 'aa')).toEqual([0, 1, 2]);
    expect(rabinKarpSearch('aaaa', 'aa')).toEqual([0, 1, 2]);
    expect(kmpSearch('abc', '')).toEqual([]);
    expect(rabinKarpSearch('ab', 'abc')).toEqual([]);
  });
});
