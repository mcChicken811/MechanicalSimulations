/**
 * Solve A x = b in place by Gaussian elimination with partial pivoting.
 * A is n×n row-major and is destroyed; the solution overwrites b.
 * Returns false if the matrix is numerically singular.
 *
 * @module
 */
export function solveInPlace(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let k = 0; k < n; k++) {
    const piv = pivot(A, n, k);
    if (Math.abs(A[piv * n + k]) < 1e-14) return false;
    if (piv !== k) swapRows(A, b, n, k, piv);
    eliminateBelow(A, b, n, k);
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i * n + j] * b[j];
    b[i] = s / A[i * n + i];
  }
  return true;
}

/** The row at or below k with the largest |A[·][k]| (the first of equals). */
function pivot(A: Float64Array, n: number, k: number): number {
  let piv = k;
  let max = Math.abs(A[k * n + k]);
  for (let i = k + 1; i < n; i++) {
    const v = Math.abs(A[i * n + k]);
    if (v > max) [max, piv] = [v, i];
  }
  return piv;
}

function swapRows(A: Float64Array, b: Float64Array, n: number, k: number, piv: number): void {
  for (let j = 0; j < n; j++) [A[k * n + j], A[piv * n + j]] = [A[piv * n + j], A[k * n + j]];
  [b[k], b[piv]] = [b[piv], b[k]];
}

/** Clears column k below its pivot. */
function eliminateBelow(A: Float64Array, b: Float64Array, n: number, k: number): void {
  const akk = A[k * n + k];
  for (let i = k + 1; i < n; i++) {
    const factor = A[i * n + k] / akk;
    if (factor === 0) continue;
    for (let j = k; j < n; j++) A[i * n + j] -= factor * A[k * n + j];
    b[i] -= factor * b[k];
  }
}
