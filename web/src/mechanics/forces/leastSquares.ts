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

/** The sparse columns by row: each row's entries as [column, value], a column's repeated rows summed. */
function byRow(cols: Entries[], rows: number): Entries[] {
  const out: Entries[] = Array.from({ length: rows }, () => []);
  cols.forEach((c, i) => {
    const sums = new Map<number, number>();
    for (const [r, v] of c) sums.set(r, (sums.get(r) ?? 0) + v);
    for (const [r, v] of sums) if (v !== 0) out[r].push([i, v]);
  });
  return out;
}

/**
 * AᵀA and Aᵀb, row by row over each row's entries: a row with k entries adds k² products, where
 * multiplying dense columns would take U² · rows (this runs every frame while a part is measured).
 */
function normalEquations(rowsOf: Entries[], b: Float64Array, U: number): [Float64Array, Float64Array] {
  const [AtA, Atb] = [new Float64Array(U * U), new Float64Array(U)];
  for (let r = 0; r < rowsOf.length; r++) {
    const row = rowsOf[r];
    for (let p = 0; p < row.length; p++) {
      const [i, vi] = row[p];
      Atb[i] += vi * b[r];
      for (let q = 0; q < row.length; q++) AtA[i * U + row[q][0]] += vi * row[q][1];
    }
  }
  return [AtA, Atb];
}

/** RMS of A x − b. */
function rms(rowsOf: Entries[], x: Float64Array, b: Float64Array): number {
  let res = 0;
  for (let r = 0; r < rowsOf.length; r++) {
    let s = -b[r];
    for (const [i, v] of rowsOf[r]) s += v * x[i];
    res += s * s;
  }
  return Math.sqrt(res / Math.max(rowsOf.length, 1));
}

export function leastSquares(cols: Entries[], b: Float64Array): Solution {
  const U = cols.length;
  const rowsOf = byRow(cols, b.length);
  const [AtA, Atb] = normalEquations(rowsOf, b, U);
  let trace = 0;
  for (let i = 0; i < U; i++) trace += AtA[i * U + i];
  const mean = trace / Math.max(U, 1);
  const K = Float64Array.from(AtA);
  for (let i = 0; i < U; i++) K[i * U + i] += Math.max(1e-12 * mean, 1e-15);
  const x = Float64Array.from(Atb);
  if (U && !solveInPlace(K, x, U)) x.fill(NaN);
  return { x, residual: rms(rowsOf, x, b), indeterminate: rankDeficient(AtA, U, 1e-9 * mean) };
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
