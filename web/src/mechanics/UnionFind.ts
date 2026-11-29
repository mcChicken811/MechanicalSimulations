/**
 * Disjoint sets of keys (union–find with path compression): which keys have been joined,
 * directly or through others. Joined bodies are found this way when deriving and drawing.
 *
 * @module
 */
export class UnionFind<K> {
  private readonly parent = new Map<K, K>();

  /** The root of k's set (k itself if it was never joined). */
  find(k: K): K {
    const p = this.parent.get(k) ?? k;
    if (p === k) return k;
    const root = this.find(p);
    this.parent.set(k, root);
    return root;
  }

  /** Joins a's set to b's. */
  union(a: K, b: K): void {
    this.parent.set(this.find(a), this.find(b));
  }

  /** Whether a and b are in one set. */
  same(a: K, b: K): boolean {
    return this.find(a) === this.find(b);
  }
}
