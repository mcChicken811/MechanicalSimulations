/**
 * The equations as tables, for engines that evaluate them without compiling (the C++ engine): one
 * table of atoms shared by every set, and per set the terms of each output. With the evaluation
 * order below, evaluating the tables gives the compiled functions' results bit for bit.
 *
 * Variables are numbered q₀…q_{n−1}, then q̇₀…q̇_{n−1}, then the parameters.
 *
 * - **Atoms:** a variable itself (kind 0), or sin (1) or cos (2) of Σ cᵢ vᵢ, summed left to right,
 *   each term cᵢ·vᵢ (vᵢ alone when cᵢ = 1). Computed once per evaluation.
 * - **Terms:** a coefficient times factors, each an atom to a power (a square is a·a; higher powers
 *   Math.pow), multiplied left to right starting from the coefficient.
 * - **Outputs:** the sum of their terms in order, in groups of 100: each group summed left to right,
 *   and each group's sum added to the running total (the first group's sum is the total's start).
 *   No terms: 0.
 *
 * @module
 */
import { atomOf, type Poly } from '../../cas/poly';
import type { Derivation } from '../derive';
import { equationSets } from '../simulate';

/** Terms per group when an output is summed (codegen's CHUNK_TERMS / 3). */
export const TERM_GROUP = 100;

/** The atoms shared by every set. */
export interface AtomTable {
  /** 0 a variable, 1 sin, 2 cos. */
  kind: Uint8Array;
  /** Atom i's linear combination is entries argStart[i] … argStart[i + 1] − 1 (a variable atom: one entry, coefficient 1). */
  argStart: Uint32Array;
  argVar: Uint32Array;
  argCoef: Float64Array;
}

/** One set's outputs as terms. */
export interface TermTable {
  /** Output i's terms are outStart[i] … outStart[i + 1] − 1. */
  outStart: Uint32Array;
  termCoef: Float64Array;
  /** Term j's factors are factorStart[j] … factorStart[j + 1] − 1. */
  factorStart: Uint32Array;
  factorAtom: Uint32Array;
  factorPow: Uint32Array;
}

/** Every equation a simulation evaluates, as tables (see equationSets for the sets and their order). */
export interface EquationTables {
  atoms: AtomTable;
  sets: Record<string, TermTable>;
}

/** The derivation's equations as tables. */
export function buildTables(d: Derivation): EquationTables {
  const n = d.coords.length;
  const varIndex = new Map<string, number>();
  d.coords.forEach((c, i) => varIndex.set(c.sym, i));
  d.coords.forEach((c, i) => varIndex.set(c.vel, n + i));
  d.params.forEach((p, i) => varIndex.set(p.sym, 2 * n + i));
  const atomIndex = new Map<string, number>();
  const kind: number[] = [];
  const argStart: number[] = [0];
  const argVar: number[] = [];
  const argCoef: number[] = [];
  const variable = (name: string) => {
    const v = varIndex.get(name);
    if (v === undefined) throw new Error(`equation tables: unbound symbol ${name}`);
    return v;
  };
  const atom = (key: string): number => {
    const known = atomIndex.get(key);
    if (known !== undefined) return known;
    const a = atomOf(key);
    if (a.kind === 'sym') {
      kind.push(0);
      argVar.push(variable(a.name));
      argCoef.push(1);
    } else {
      kind.push(a.kind === 'sin' ? 1 : 2);
      for (const [name, c] of a.arg) {
        argVar.push(variable(name));
        argCoef.push(c);
      }
    }
    argStart.push(argVar.length);
    atomIndex.set(key, kind.length - 1);
    return kind.length - 1;
  };
  const table = (polys: readonly Poly[]): TermTable => {
    const outStart = [0];
    const termCoef: number[] = [];
    const factorStart = [0];
    const factorAtom: number[] = [];
    const factorPow: number[] = [];
    for (const poly of polys) {
      for (const t of poly.terms.values()) {
        termCoef.push(t.coef);
        for (const [key, pw] of t.mono) {
          factorAtom.push(atom(key));
          factorPow.push(pw);
        }
        factorStart.push(factorAtom.length);
      }
      outStart.push(termCoef.length);
    }
    return { outStart: Uint32Array.from(outStart), termCoef: Float64Array.from(termCoef), factorStart: Uint32Array.from(factorStart), factorAtom: Uint32Array.from(factorAtom), factorPow: Uint32Array.from(factorPow) };
  };
  const sets = Object.fromEntries(Object.entries(equationSets(d)).map(([name, polys]) => [name, table(polys)]));
  return { atoms: { kind: Uint8Array.from(kind), argStart: Uint32Array.from(argStart), argVar: Uint32Array.from(argVar), argCoef: Float64Array.from(argCoef) }, sets };
}

/** The atoms' values for variables v (q, then q̇, then the parameters). */
export function evaluateAtoms(a: AtomTable, v: ArrayLike<number>, out: Float64Array) {
  for (let i = 0; i < a.kind.length; i++) {
    const [s, e] = [a.argStart[i], a.argStart[i + 1]];
    if (a.kind[i] === 0) {
      out[i] = v[a.argVar[s]];
      continue;
    }
    let x = a.argCoef[s] === 1 ? v[a.argVar[s]] : a.argCoef[s] * v[a.argVar[s]];
    for (let k = s + 1; k < e; k++) x = x + (a.argCoef[k] === 1 ? v[a.argVar[k]] : a.argCoef[k] * v[a.argVar[k]]);
    out[i] = a.kind[i] === 1 ? Math.sin(x) : Math.cos(x);
  }
}

/** A set's outputs from the atoms' values: the reference evaluation (see the module comment for its order). */
export function evaluateSet(t: TermTable, atoms: ArrayLike<number>, out: Float64Array) {
  const factor = (k: number) => {
    const a = atoms[t.factorAtom[k]];
    const pw = t.factorPow[k];
    return pw === 1 ? a : pw === 2 ? a * a : a ** pw;
  };
  for (let i = 0; i + 1 < t.outStart.length; i++) {
    const [s, e] = [t.outStart[i], t.outStart[i + 1]];
    let total = 0;
    for (let g = s; g < e; g += TERM_GROUP) {
      let sum = 0;
      for (let j = g; j < Math.min(e, g + TERM_GROUP); j++) {
        let term = t.termCoef[j];
        for (let k = t.factorStart[j]; k < t.factorStart[j + 1]; k++) term = term * factor(k);
        sum = j === g ? term : sum + term;
      }
      total = g === s ? sum : total + sum;
    }
    out[i] = total;
  }
}
