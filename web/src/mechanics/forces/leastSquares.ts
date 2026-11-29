/**
 * Solves A x = b by least squares, x = (AᵀA + εI)⁻¹ Aᵀ b, the minimum-norm solution where A's
 * columns are dependent (redundant supports); with the residual's RMS and whether A is rank
 * deficient.
 *
 * @module
 */
import { solveInPlace } from '../linalg';
import type { Entries } from './Unknowns';

export interface Solution {
  x: Float64Array;
  /** RMS of A x − b. */
  residual: number;
  /** AᵀA is singular: the split between the dependent columns is the minimum-norm one, not the only one. */
  indeterminate: boolean;
}

/** AᵀA and Aᵀb of the sparse columns, densified. */
function normalEquations(dense: Float64Array[], b: Float64Array): [Float64Array, Float64Array] {
  const U = dense.length;
  const [AtA, Atb] = [new Float64Array(U * U), new Float64Array(U)];
  for (let i = 0; i < U; i++) {
    Atb[i] = dense[i].reduce((s, v, r) => s + v * b[r], 0);
    for (let j = i; j < U; j++) AtA[i * U + j] = AtA[j * U + i] = dense[i].reduce((s, v, r) => s + v * dense[j][r], 0);
  }
  return [AtA, Atb];
}

export function leastSquares(cols: Entries[], b: Float64Array): Solution {
  const rows = b.length;
  const U = cols.length;
  const dense = cols.map((c) => {
    const v = new Float64Array(rows);
    for (const [r, val] of c) v[r] += val;
    return v;
  });
  const [AtA, Atb] = normalEquations(dense, b);
  let trace = 0;
  for (let i = 0; i < U; i++) trace += AtA[i * U + i];
  const mean = trace / Math.max(U, 1);
  const K = Float64Array.from(AtA);
  for (let i = 0; i < U; i++) K[i * U + i] += Math.max(1e-12 * mean, 1e-15);
  const x = Float64Array.from(Atb);
  if (U && !solveInPlace(K, x, U)) x.fill(NaN);
  let res = 0;
  for (let r = 0; r < rows; r++) {
    const s = dense.reduce((acc, col, i) => acc + col[r] * x[i], -b[r]);
    res += s * s;
  }
  return { x, residual: Math.sqrt(res / Math.max(rows, 1)), indeterminate: rankDeficient(AtA, U, 1e-9 * mean) };
}

/** Whether a symmetric matrix has a pivot below tol (Gaussian elimination with partial pivoting). */
function rankDeficient(M0: Float64Array, n: number, tol: number): boolean {
  const M = Float64Array.from(M0);
  for (let k = 0; k < n; k++) {
    const piv = pivotRow(M, n, k);
    if (Math.abs(M[piv * n + k]) < tol) return true;
    if (piv !== k) swapRows(M, n, k, piv);
    for (let i = k + 1; i < n; i++) {
      const f = M[i * n + k] / M[k * n + k];
      if (f) for (let j = k; j < n; j++) M[i * n + j] -= f * M[k * n + j];
    }
  }
  return false;
}

function pivotRow(M: Float64Array, n: number, k: number): number {
  let piv = k;
  for (let i = k + 1; i < n; i++) if (Math.abs(M[i * n + k]) > Math.abs(M[piv * n + k])) piv = i;
  return piv;
}

function swapRows(M: Float64Array, n: number, a: number, b: number): void {
  for (let j = 0; j < n; j++) [M[a * n + j], M[b * n + j]] = [M[b * n + j], M[a * n + j]];
}
