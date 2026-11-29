/**
 * The equations panel: typesets a Derivation with KaTeX in small slices behind a progress bar, so large mechanisms don't freeze the page.
 *
 * @module
 */
import katex from 'katex';
import { gearLabel, linkLabel, pointLabel } from '../mechanics/model';
import type { Derivation } from '../mechanics/derive';
import { constraintLatex, coordinatesLatex, energyLatex, equationLatex, generalFormLatex, potentialLatex, springLatex } from './eomLatex';

const katexHtml = (s: string, display = true) => katex.renderToString(s, { displayMode: display, throwOnError: false, strict: 'ignore' });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * LaTeX longer than this is not typeset up front. A big mechanism (the 30-link chain) has
 * equations of 17 kB and a kinetic energy of 170 kB, which typeset to tens of megabytes of HTML
 * and freeze the page for seconds. Such an equation shows a placeholder that typesets on demand.
 */
const MAX_TEX = 4000;

function tex(s: string, display = true): string {
  if (s.length <= MAX_TEX) return katexHtml(s, display);
  return `<div class="eq-long" data-tex="${esc(s)}"><span>Too long to show here (${Math.round(s.length / 1000)} kB of LaTeX).</span> <button class="show-tex">Show</button></div>`;
}

/** Let the Show buttons of long equations typeset them. Call once for the panel element. */
export function enableLongEquations(el: HTMLElement) {
  el.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('.show-tex');
    const box = button?.closest<HTMLElement>('.eq-long');
    if (!box) return;
    box.outerHTML = katexHtml(box.dataset.tex ?? '');
  });
}

/** The ground, as the equations panel describes it (slope in degrees). */
export interface GroundNote {
  points: [number, number][];
  restitution: number;
  friction: number;
  zeta: number;
  omega: number;
}

export function renderEomPanel(el: HTMLElement, d: Derivation | null, error: string | null, friction = false, ground: GroundNote | null = null) {
  const steps = eomPanelSteps(d, error, friction, ground);
  for (;;) {
    const r = steps.next();
    if (r.done) {
      el.innerHTML = r.value;
      return;
    }
  }
}

/**
 * Typeset the panel as a generator: it yields its progress (0 → 1) between equations, so the
 * app can typeset a big mechanism a slice at a time, and returns the panel's HTML.
 */
/** The coordinates, with the degrees of freedom and how many constraints take from them. */
function coordinatesSection(d: Derivation): string {
  const parts: string[] = [];
  const dof = d.coords.length - d.constraints.length;
  parts.push(`<section><h3>Generalized coordinates <span class="pill">${dof} DOF</span></h3>${tex(coordinatesLatex(d))}`);
  if (d.constraints.length)
    parts.push(`<p class="note">${d.coords.length} coordinates − ${d.constraints.length} constraint${d.constraints.length > 1 ? 's' : ''}</p>`);
  parts.push('</section>');
  return parts.join('');
}

/** What the equations' forces are: the pull (and the ground), the multipliers, the motors. */
function forcesNote(d: Derivation, ground: GroundNote | null): string {
  const parts: string[] = [];
  parts.push(
    `<p class="note">${tex('Q_{q_i}', false)} is the generalized force from your mouse pull${ground ? ' and from ground contact' : ''}, ${tex('Q = J^{\\mathsf T} F', false)}` +
      (d.constraints.length ? `, and ${tex('\\lambda_k', false)} are Lagrange multipliers.` : '.') +
      (d.motors.length
        ? ` ${tex('\\tau_{\\mathrm{g}}', false)} is the torque of the motor on gear g; its housing (turning by ${tex('\\psi', false)}, or mounted on the ground, or joined to other bodies) takes ${tex('-\\tau_{\\mathrm{g}}', false)}, so the torque acts on the gear's turn in its housing, ${tex('\\rho = \\varphi - \\psi', false)}` +
          (d.motors.some((m) => m.b) ? `; ${tex('b_{\\mathrm{g}} = |\\tau_{\\mathrm{g}}|/\\Omega_{\\mathrm{g}}', false)} makes it fall to zero at the motor's no-load speed ${tex('\\Omega_{\\mathrm{g}}', false)}, turning the way it pushes.` : '.')
        : '') +
      `</p></section>`,
  );
  return parts.join('');
}

/** Friction: the Rayleigh dissipation function, how it heats the joints, and where it acts. */
function frictionSection(d: Derivation): string {
  const parts: string[] = [];
  const racks = new Set(d.meshes.filter((m) => m.kind === 'rack').map((m) => m.b));
  const bodies = (j: Derivation['joints'][number]) => [
    ...j.bars.map((b) => `${racks.has(b.link) ? 'rack' : 'bar'} ${linkLabel(b.link)}`),
    ...j.gears.map((g) => `g${gearLabel(g)}`),
    ...(j.ground ? [j.rail !== null ? 'slider' : 'ground'] : []),
  ];
  const pinJoints = d.joints.filter((j) => bodies(j).length >= 2);
  const rails = d.joints.filter((j) => j.rail !== null);
  parts.push('<section><h3>Friction</h3>');
  parts.push(
    tex(
      `R = \\tfrac{1}{2} c_{p} \\sum_{\\text{joints}} \\sum_{i<k} (\\omega_i - \\omega_k)^2` +
        (rails.length ? ` + \\tfrac{1}{2} c_{r} \\sum_{\\text{rails}} v^2` : '') +
        (d.meshes.length ? ` + \\tfrac{1}{2} c_{g} \\sum_{\\text{meshes}} v_{\\text{pitch}}^2` : ''),
    ),
  );
  parts.push(
    `<p class="note">Rayleigh dissipation function: ${tex('\\omega_i', false)} are the rotation rates of the bodies meeting at a joint. Friction removes power ${tex('P = 2R', false)}, which heats each joint: ${tex('C\\,\\dot{\\Delta T} = P - \\tfrac{C}{\\tau}\\Delta T', false)} (Newton cooling).</p>`,
  );
  const rows = [
    ...pinJoints.map((j) => `<li>joint ${pointLabel(j.id)}: ${esc(bodies(j).join(' ↔ '))}</li>`),
    ...rails.map((j) => `<li>joint ${pointLabel(j.id)}: slides on its rail</li>`),
    ...d.meshes.map((m) => `<li>teeth of g${gearLabel(m.a)} and ${m.kind === 'rack' ? `rack ${linkLabel(m.b)}` : `g${gearLabel(m.b)}`}</li>`),
  ];
  parts.push(rows.length ? `<ul class="note">${rows.join('')}</ul>` : '<p class="note">No joint joins two bodies yet.</p>');
  parts.push('</section>');
  return parts.join('');
}

/** Ground contact: the contact model and its numbers. */
function groundSection(ground: GroundNote): string {
  const parts: string[] = [];
  parts.push('<section><h3>Ground contact</h3>');
  parts.push(tex(`Q_c = \\sum_{\\text{touching } p} J_p^{\\mathsf T}\\left(F_n\\,\\mathbf n + F_t\\,\\mathbf t\\right)`));
  parts.push(tex('F_n = \\max\\left(0,\\ m_p\\omega^2\\delta_p + 2\\zeta\\, m_p\\omega\\,\\dot\\delta_p\\right),\\qquad |F_t| \\le \\mu F_n'));
  parts.push(
    `<p class="note">The ground is a terrain line through ${ground.points.length} waypoints, level beyond the first and the last; ${tex('\\mathbf n', false)} and ${tex('\\mathbf t', false)} are the normal and direction of the segment under each point. ` +
      `Every joint, and the lowest point of every gear rim, is checked against it (a bar cannot cross a segment before one of its ends does). ` +
      `A point sunk by ${tex('\\delta_p', false)} is pushed out by a spring-damper scaled by the effective mass ${tex('m_p', false)} it pushes against, ` +
      `so every contact responds at ${tex(`\\omega = ${ground.omega}\\ \\mathrm{rad/s}`, false)} whatever it carries. ` +
      `${tex(`\\zeta = ${ground.zeta.toFixed(3)}`, false)} gives the restitution ${tex(`e = ${ground.restitution.toFixed(2)}`, false)}; ` +
      `friction holds a point where it landed until ${tex(`|F_t|`, false)} reaches ${tex(`\\mu F_n`, false)}, ${tex(`\\mu = ${ground.friction.toFixed(2)}`, false)}, and then lets it slide. ` +
      `These forces are evaluated numerically every step; they are not part of the symbolic equations above.</p>`,
  );
  parts.push('</section>');
  return parts.join('');
}

/** Propellers: their energy and the air's forces. */
function propellerSection(): string {
  const parts: string[] = [];
  parts.push('<section><h3>Propellers</h3>');
  parts.push(tex('T = \\tfrac{1}{2} m\\,(\\dot x^2 + \\dot y^2) + \\tfrac{1}{2}\\left(I_1 \\dot\\varphi^2 + I_2\\, \\dot\\theta^2 \\sin^2\\varphi + I_3\\, \\dot\\theta^2 \\cos^2\\varphi\\right)'));
  parts.push(
    `<p class="note">A propeller is a 3D rigid body kept to the plane: its hub moves by ${tex('x, y', false)} and yaws by ${tex('\\theta', false)}, and its blades spin by ${tex('\\varphi', false)} about an axis in the plane (Euler angles ${tex('\\theta', false)} then ${tex('\\varphi', false)}). ` +
      `In body axes (spin axis, blade 1, third axis) its angular velocity is ${tex('\\omega = (\\dot\\varphi,\\ \\dot\\theta\\sin\\varphi,\\ \\dot\\theta\\cos\\varphi)', false)}; the 3D energy ${tex('\\tfrac12 m v^2 + \\tfrac12 \\omega^{\\mathsf T} I\\, \\omega', false)} without ${tex('z', false)} and the tilt out of the plane gives the form above (with three or more blades ${tex('I_2 = I_3', false)}). A motor on it drives ${tex('\\varphi', false)}, its housing being the hub.</p>`,
  );
  parts.push(tex('T_{\\text{air}} = \\pm\\rho D^4 C_T\\, n|n| - \\rho D^3 \\tfrac{C_T}{J_0}\\, |n|\\, v_{\\parallel},\\quad H = -\\rho D^3 C_H\\, |n|\\, v_{\\perp},\\quad Q_\\varphi = -\\rho D^5 C_Q\\, n|n|'));
  parts.push(
    `<p class="note">The air, with ${tex('n = \\dot\\varphi/2\\pi', false)} the spin in rev/s and ${tex('D', false)} the diameter: thrust along the axis (the standard ${tex('T = C_T \\rho n^2 D^4', false)}, its coefficient falling linearly with the advance ratio ${tex('J = v_{\\parallel}/nD', false)} to zero at ${tex('J_0', false)}), rotor drag across the axis (the H-force), and the air torque against the spin. ` +
      `They act at the centre, ${tex('Q = J_c^{\\mathsf T}(T_{\\text{air}}\\mathbf n + H\\mathbf e)', false)}, with ${tex('Q_\\varphi', false)} on the spin; evaluated numerically every step. Their work ${tex('W_a', false)} enters the energy budget.</p>`,
  );
  parts.push('</section>');
  return parts.join('');
}

/** Slider stops: the contact model, and each stop. */
function stopsSection(d: Derivation): string {
  const parts: string[] = [];
  const m = (v: number | null) => (v === null ? 'no stop' : `${v.toFixed(2)}\u00a0m`);
  parts.push('<section><h3>Slider stops</h3>');
  parts.push(tex('Q = \\pm F\\,\\frac{\\partial s}{\\partial q},\\qquad F = \\max\\left(0,\\ m\\omega^2\\delta + 2\\zeta\\, m\\omega\\,\\dot\\delta\\right)'));
  parts.push(
    `<p class="note">${tex('s', false)} is a slider joint's travel along its rail from where it was drawn (on a body's rail, relative to the body). ` +
      `Past an end by ${tex('\\delta', false)} it is pushed back, with the same contact model as the ground: ${tex('m', false)} is the effective mass along ${tex('\\partial s/\\partial q', false)}, ` +
      `and ${tex('\\zeta', false)} gives the stop's restitution. Evaluated numerically every step.</p>`,
  );
  parts.push(`<ul class="note">${d.sliderStops.map((st) => `<li>joint ${pointLabel(st.joint)}: from ${m(st.min)} to ${m(st.max)}, restitution ${st.restitution.toFixed(2)}</li>`).join('')}</ul>`);
  parts.push('</section>');
  return parts.join('');
}

/** What springs add to the equations (tension-only ones too). */
function springsNote(d: Derivation): string {
  const parts: string[] = [];
  parts.push(
    `<p class="note">Springs add no constraint. Each adds ${tex('V_j = \\tfrac{1}{2} k_j (\\ell_j - \\ell_{0,j})^2', false)} to the potential energy, ` +
      `so equation ${tex('q_i', false)} gains ${tex('-\\partial V_j/\\partial q_i = -k_j\\left(1 - \\ell_{0,j}/\\ell_j\\right)\\tfrac{1}{2}\\,\\partial(\\ell_j^2)/\\partial q_i', false)}.` +
      (d.springs.some((s) => s.tensionOnly)
        ? ` A tension-only spring (a cable or ligament) acts only while stretched: its terms carry ${tex('\\max(0,\\,\\cdot)', false)}, and it is slack when ${tex('\\ell_j < \\ell_{0,j}', false)}.`
        : '') +
      `</p>`,
  );
  return parts.join('');
}

export function* eomPanelSteps(d: Derivation | null, error: string | null, friction = false, ground: GroundNote | null = null): Generator<number, string, void> {
  if (error) return `<p class="eom-error">Could not derive the equations: ${esc(error)}</p>`;
  if (!d || d.coords.length === 0)
    return `<p class="eom-empty">Draw a bar to start. The equations of motion are derived automatically from the geometry.</p>`;
  return yield* derivationSteps(d, friction, ground);
}

/** The panel for a derivation with coordinates, yielding its progress after each equation, spring and constraint. */
function* derivationSteps(d: Derivation, friction: boolean, ground: GroundNote | null): Generator<number, string, void> {
  // the equations, constraints and springs are the slow part; the rest counts as two items
  const total = d.coords.length + d.constraints.length + d.springs.length + 2;
  let done = 0;
  const step = () => ++done / total;
  const parts: string[] = [];

  parts.push(coordinatesSection(d));
  parts.push(`<section><h3>Equations of motion</h3>${tex(generalFormLatex(d, friction))}`);
  for (const [i, c] of d.coords.entries()) {
    parts.push(`<div class="eq"><div class="eq-label">${tex(c.latex, false)}</div>${tex(equationLatex(d, i))}</div>`);
    yield step();
  }
  parts.push(forcesNote(d, ground));

  parts.push(...notes(d, friction, ground));

  if (d.springs.length) {
    parts.push('<section><h3>Springs</h3>');
    parts.push(springsNote(d));
    for (let j = 0; j < d.springs.length; j++) {
      parts.push(`<div class="eq">${tex(springLatex(d, j))}</div>`);
      yield step();
    }
    parts.push('</section>');
  }

  if (d.constraints.length) {
    parts.push('<section><h3>Constraints</h3>');
    for (const [k, c] of d.constraints.entries()) {
      parts.push(`<div class="eq">${tex(constraintLatex(d, k))}<div class="reason">${esc(c.reason)}</div></div>`);
      yield step();
    }
    parts.push('</section>');
  }

  parts.push(
    `<details><summary>Energies</summary>${tex(energyLatex('T', d.T))}${tex(potentialLatex(d))}<p class="note">V up to an additive constant.</p></details>`,
  );
  yield step();
  parts.push(parametersAndWarnings(d));
  yield 1;
  return parts.join('');
}

/** The sections on what the simulator adds, as far as the mechanism has it: friction, ground contact, propellers, slider stops. */
function notes(d: Derivation, friction: boolean, ground: GroundNote | null): string[] {
  const out: string[] = [];
  if (friction) out.push(frictionSection(d));
  if (ground) out.push(groundSection(ground));
  if (d.propellers.length) out.push(propellerSection());
  if (d.sliderStops.length) out.push(stopsSection(d));
  return out;
}

/** The parameters and their values, and the derivation's warnings. */
function parametersAndWarnings(d: Derivation): string {
  const rows = d.params.map((p) => `<tr><td>${tex(p.latex, false)}</td><td>${Number.isInteger(p.value) ? p.value : p.value.toFixed(3)} ${esc(p.unit)}</td></tr>`);
  const warnings = d.warnings.length ? `<ul class="warnings">${d.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
  return `<details><summary>Parameters</summary><table class="params">${rows.join('')}</table></details>${warnings}`;
}
