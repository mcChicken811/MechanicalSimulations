/**
 * Ground contact: joints, gear and wheel rims, and bars resting across terrain peaks, pushed out of
 * the ground by a spring-damper whose stiffness is scaled by the effective mass it pushes against
 * (MuJoCo's idea: every contact responds at the same rate), with friction that holds until
 * μ times the normal force, then slides. Impacts and sliding are counted as heat.
 *
 * @module
 */
import { type ContactCandidate, type ContactState, type Disk, type GroundSettings, type DiskFeature, Terrain, CONTACT_OMEGA, dampingRatio, type PointLoad, PEAK_REACH, type Simulator } from '../simulate';


type Segment = ReturnType<Terrain['segments']>[number];

/** Where a peak touches a bar: s along it, its upper normal n and direction t, how far it pokes in (δ), and the point. */
interface PeakTouch {
  s: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  delta: number;
  at: [number, number];
}

/** Ground contact in a running simulation. */
export class GroundContact {
  readonly candidates: ContactCandidate[];

  readonly contacts: (ContactState | null)[];

  readonly disks: Disk[];

  /** The gear id of each disk. */
  readonly diskGear: number[];

  /** Rim contacts in progress, by "disk:feature" (see diskFeatures). */
  readonly diskContacts = new Map<string, ContactState>();

  /** Bars, by the point indices of their ends, for the terrain's peaks to push on. */
  readonly bars: { ia: number; ib: number; link: number }[];

  /** Peak–bar contacts in progress, by "peak:bar": the effective mass along the bar's normal. */
  private readonly peakContacts = new Map<string, number>();

  readonly Jn: Float64Array;

  readonly Jt: Float64Array;

  /**
   * Fill Jn, Jt (rows of ∂(contact point)/∂q along the ground normal and tangent) for one
   * candidate, with pos and jac already filled, and return its gap above the ground and its
   * position along the ground.
   */
  private contactGeometry(c: ContactCandidate, g: GroundSettings): { gap: number; along: number; nx: number; ny: number; tx: number; ty: number } {
    const { n, pos, jac } = this.sim, { Jn, Jt } = this;
    const i = c.point;
    const px = pos[2 * i];
    const py = pos[2 * i + 1];
    // the terrain segment under the point
    const seg = this.terrain(g).at(px);
    const { nx, ny, tx, ty } = seg;
    for (let m = 0; m < n; m++) {
      const jx = jac[i * 2 * n + m];
      const jy = jac[i * 2 * n + n + m];
      Jn[m] = nx * jx + ny * jy;
      Jt[m] = tx * jx + ty * jy;
    }
    return { gap: nx * (px - seg.x0) + ny * (py - seg.y0), along: seg.s + tx * (px - seg.x0) + ty * (py - seg.y0), nx, ny, tx, ty };
  }

  /**
   * The places where rim `k` touches the terrain, or is within `margin` of it (pos filled): the
   * inside of each segment its centre is above (at a valley it can touch both sides), and each
   * waypoint at a crest whose corner region holds the centre (where it rolls over the peak).
   */
  private diskFeatures(k: number, g: GroundSettings, margin: number): DiskFeature[] {
    const { point, radius: R } = this.disks[k];
    const cx = this.sim.pos[2 * point];
    const cy = this.sim.pos[2 * point + 1];
    const reach = R + margin;
    const segs = this.terrain(g).segments();
    const out: DiskFeature[] = [];
    segs.forEach((sg, i) => {
      if (cx < Math.min(sg.x0, sg.x1) - reach || cx > Math.max(sg.x0, sg.x1) + reach) return;
      const [rx, ry] = [cx - sg.x0, cy - sg.y0];
      const u = rx * sg.tx + ry * sg.ty;
      const h = rx * sg.nx + ry * sg.ny; // height of the centre above the segment's line
      // inside the segment, and above it (a centre behind the line is on the far side of a cliff)
      if (u > 0 && u < sg.L && h > 0 && h < reach) out.push({ key: `${k}:s${i}`, gap: h - R, nx: sg.nx, ny: sg.ny, along: sg.s + u });
      const crest = segs[i + 1] && this.crestFeature(k, i, sg, segs[i + 1], cx, cy, R, reach);
      if (crest) out.push(crest);
    });
    return out;
  }

  /**
   * The waypoint joining segment i to the next: touched at its corner when the rim's centre is past
   * this segment's end and short of the next one's start, which happens only at a crest.
   */
  private crestFeature(k: number, i: number, sg: Segment, next: Segment, cx: number, cy: number, R: number, reach: number): DiskFeature | null {
    const [vx, vy] = [cx - sg.x1, cy - sg.y1];
    if (vx * sg.tx + vy * sg.ty < 0 || vx * next.tx + vy * next.ty > 0) return null;
    const dist = Math.hypot(vx, vy);
    return dist > 1e-9 && dist < reach ? { key: `${k}:v${i}`, gap: dist - R, nx: vx / dist, ny: vy / dist, along: next.s } : null;
  }

  /**
   * Fill Jn, Jt for rim k touching at a point with normal n (towards the centre): that point,
   * r = −R n from the centre, moves with the disk, ṙ_p = ṙ_c + φ̇ k × r, and k × r = R t
   * (t = (n_y, −n_x)), so the spin adds R φ̇ along the ground only.
   */
  private diskJacobians(k: number, nx: number, ny: number) {
    const { n, jac } = this.sim, { Jn, Jt } = this;
    const { point: i, phi, radius } = this.disks[k];
    const [tx, ty] = [ny, -nx];
    for (let m = 0; m < n; m++) {
      const jx = jac[i * 2 * n + m];
      const jy = jac[i * 2 * n + n + m];
      Jn[m] = nx * jx + ny * jy;
      Jt[m] = tx * jx + ty * jy;
    }
    if (phi >= 0) Jt[phi] += radius;
  }

  private terrainCache: { of: GroundSettings; terrain: Terrain } | null = null;

  /** The ground's terrain, rebuilt when the ground settings change. */
  private terrain(g: GroundSettings): Terrain {
    if (this.terrainCache?.of !== g) this.terrainCache = { of: g, terrain: new Terrain(g.points) };
    return this.terrainCache.terrain;
  }

  /** Normal and friction force of one touching candidate; also returns the power it dissipates. */
  private contactForce(st: ContactState, g: GroundSettings, delta: number, vn: number, vt: number, along: number, rolling: boolean) {
    const w = CONTACT_OMEGA;
    const zeta = dampingRatio(g.restitution);
    const kn = st.mn * w * w;
    let Fn = kn * delta - 2 * zeta * st.mn * w * vn; // vn = −δ̇
    if (Fn < 0) Fn = 0;
    let Ft = 0;
    if (g.friction > 0 && Fn > 0) {
      const kt = st.mt * w * w;
      const ct = 2 * st.mt * w;
      Ft = !rolling && st.anchor !== null ? -kt * (along - st.anchor) - ct * vt : -ct * vt;
      const lim = g.friction * Fn;
      if (Ft > lim) Ft = lim;
      else if (Ft < -lim) Ft = -lim;
    }
    // power lost: what the normal spring-damper does beyond the stored ½kδ², and all friction work
    const loss = vn * (kn * delta - Fn) - Ft * vt;
    return { Fn, Ft, loss };
  }

  /** Add the ground's contact forces Q = Jᵀ(F_n n + F_t t) to f. */
  applyContacts(q: Float64Array, qd: Float64Array, f: Float64Array, stage: number) {
    const g = this.sim.ground;
    if (stage >= 0) this.sim.stageContactPower[stage] = 0;
    if (!g) return;
    const { n, sys, pos, jac } = this.sim, { Jn, Jt, candidates, contacts } = this;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    let power = 0;
    // one touching point: Jn, Jt filled; its state is created when it first touches
    const push = (gap: number, along: number, rolling: boolean, state: () => ContactState | undefined | null, start: (st: ContactState) => void, where?: () => Omit<PointLoad, 'type'> & { n: [number, number]; t: [number, number] }) => {
      let st = state();
      if (!st) {
        // a new contact: the effective masses it pushes against, along n and along t
        const wn = this.sim.mobility(q, Jn);
        if (wn < 1e-12) return; // pinned: it cannot move into the ground anyway
        const wt = this.sim.mobility(q, Jt);
        st = { mn: 1 / wn, mt: wt > 1e-12 ? 1 / wt : 1 / wn, anchor: null, fresh: true };
        start(st);
      }
      let vn = 0;
      let vt = 0;
      for (let m = 0; m < n; m++) {
        vn += Jn[m] * qd[m];
        vt += Jt[m] * qd[m];
      }
      const { Fn, Ft, loss } = this.contactForce(st, g, -gap, vn, vt, along, rolling);
      for (let m = 0; m < n; m++) f[m] += Jn[m] * Fn + Jt[m] * Ft;
      power += loss;
      if (this.sim.capture && where) {
        const w = where();
        this.sim.capture.points.push({ type: 'contact', at: w.at, on: w.on, F: [Fn * w.n[0] + Ft * w.t[0], Fn * w.n[1] + Ft * w.t[1]] });
      }
    };
    candidates.forEach((c, ci) => {
      const { gap, along, nx, ny, tx, ty } = this.contactGeometry(c, g);
      if (gap < 0)
        push(gap, along, false, () => contacts[ci], (st) => (contacts[ci] = st), () => ({
          at: [pos[2 * c.point], pos[2 * c.point + 1]],
          on: { kind: 'node', id: this.sim.pointIds[c.point] },
          F: [0, 0],
          n: [nx, ny],
          t: [tx, ty],
        }));
    });
    const { diskContacts } = this;
    this.disks.forEach((_, k) => {
      for (const ft of this.diskFeatures(k, g, 0)) {
        if (ft.gap >= 0) continue;
        this.diskJacobians(k, ft.nx, ft.ny);
        // a rolling rim has no fixed contact point: its friction is viscous, on the slip speed
        const dk = this.disks[k];
        push(ft.gap, ft.along, true, () => diskContacts.get(ft.key), (st) => diskContacts.set(ft.key, st), () => ({
          // the rim's touching point, R from the centre against the normal, on the gear
          at: [pos[2 * dk.point] - dk.radius * ft.nx, pos[2 * dk.point + 1] - dk.radius * ft.ny],
          on: { kind: 'gear', id: this.diskGear[k] },
          F: [0, 0],
          n: [ft.nx, ft.ny],
          t: [ft.ny, -ft.nx],
        }));
      }
    });
    power += this.applyPeaks(q, qd, f, g);
    if (stage >= 0) this.sim.stageContactPower[stage] = power;
  }

  /**
   * The terrain's peaks (waypoints where it turns downhill) against the middles of bars: a bar
   * can rest across a peak with both ends above the ground, where the joint checks cannot see
   * it. If a peak is above the bar's line within its span, the bar is pushed up there, along its
   * normal, by the same contact force (F = max(0, kδ + cδ̇), k = mω² with m the effective mass of
   * that point along the normal), with viscous friction along the bar up to μF. Returns the
   * power dissipated. With pos and jac filled.
   */
  private applyPeaks(q: Float64Array, qd: Float64Array, f: Float64Array, g: GroundSettings): number {
    const { bars, peakContacts } = this;
    const peaks = this.terrainPeaks(g);
    if (!peaks.length || !bars.length) return 0;
    let power = 0;
    const live = new Set<string>();
    for (const [pi, [vx, vy]] of peaks.entries())
      bars.forEach((bar, bi) => {
        const touch = this.peakTouch(vx, vy, bar);
        if (!touch) return;
        live.add(`${pi}:${bi}`);
        power += this.pushAtPeak(q, qd, f, g, `${pi}:${bi}`, bar, touch);
      });
    for (const key of [...peakContacts.keys()]) if (!live.has(key)) peakContacts.delete(key);
    return power;
  }

  /**
   * Whether peak (vx, vy) touches a bar's middle: how far along it (s), its upper normal n and its
   * direction t, and how far the peak pokes above it (δ); null if it cannot. With pos filled.
   */
  private peakTouch(vx: number, vy: number, { ia, ib }: { ia: number; ib: number }): PeakTouch | null {
    const pos = this.sim.pos;
    const [ax, ay, bx, by] = [pos[2 * ia], pos[2 * ia + 1], pos[2 * ib], pos[2 * ib + 1]];
    const [dx, dy] = [bx - ax, by - ay];
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) return null;
    const s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
    if (s <= 0.01 || s >= 0.99) return null; // the ends are the joints' own contacts
    // the bar's normal on the upper side (a bar steeper than 60° is left to its ends)
    let [nx, ny] = [-dy / L, dx / L];
    if (ny < 0) [nx, ny] = [-nx, -ny];
    if (ny < 0.5) return null;
    const delta = (vx - ax) * nx + (vy - ay) * ny; // how far the peak pokes above the bar
    // a real contact sinks millimetres; a peak far "above" the line is beside the bar, not in it
    if (delta <= 0 || delta > PEAK_REACH) return null;
    return { s, nx, ny, tx: dx / L, ty: dy / L, delta, at: [ax + s * dx, ay + s * dy] };
  }

  /**
   * A bar pushed up at a peak, along its normal, by the contact force F = max(0, kδ + cδ̇), with
   * viscous friction along it up to μF; the power dissipated.
   */
  private pushAtPeak(q: Float64Array, qd: Float64Array, f: Float64Array, g: GroundSettings, key: string, bar: { ia: number; ib: number; link: number }, c: PeakTouch): number {
    const { n, jac } = this.sim, { Jn, Jt, peakContacts } = this;
    const { ia, ib } = bar;
    const { s, nx, ny, tx, ty, delta } = c;
    // rows of the bar's material point at s: (1 − s) J_a + s J_b, along n and along the bar
    for (let m = 0; m < n; m++) {
      const jx = (1 - s) * jac[ia * 2 * n + m] + s * jac[ib * 2 * n + m];
      const jy = (1 - s) * jac[ia * 2 * n + n + m] + s * jac[ib * 2 * n + n + m];
      Jn[m] = nx * jx + ny * jy;
      Jt[m] = tx * jx + ty * jy;
    }
    let mass = peakContacts.get(key);
    if (mass === undefined) {
      const wn = this.sim.mobility(q, Jn);
      if (wn < 1e-12) return 0;
      mass = 1 / wn;
      peakContacts.set(key, mass);
    }
    let vn = 0;
    let vt = 0;
    for (let m = 0; m < n; m++) {
      vn += Jn[m] * qd[m];
      vt += Jt[m] * qd[m];
    }
    const w0 = CONTACT_OMEGA;
    const kk = mass * w0 * w0;
    let Fn = kk * delta - 2 * dampingRatio(g.restitution) * mass * w0 * vn; // δ̇ = −v_n (the peak stands still)
    if (Fn < 0) Fn = 0;
    let Ft = -2 * mass * w0 * vt;
    const lim = g.friction * Fn;
    Ft = Math.max(-lim, Math.min(lim, Ft));
    for (let m = 0; m < n; m++) f[m] += Jn[m] * Fn + Jt[m] * Ft;
    this.sim.capture?.points.push({ type: 'contact', at: c.at, on: { kind: 'link', id: bar.link }, F: [Fn * nx + Ft * tx, Fn * ny + Ft * ty] });
    return vn * (kk * delta - Fn) - Ft * vt;
  }

  /** For each peak and bar: how far the peak pokes above the bar's middle (−∞ if it cannot touch). With pos filled. */
  private peakDepths(g: GroundSettings, each: (key: string, delta: number) => void) {
    const { pos } = this.sim, { bars } = this;
    for (const [pi, [vx, vy]] of this.terrainPeaks(g).entries())
      bars.forEach(({ ia, ib }, bi) => {
        const [ax, ay, bx, by] = [pos[2 * ia], pos[2 * ia + 1], pos[2 * ib], pos[2 * ib + 1]];
        const [dx, dy] = [bx - ax, by - ay];
        const L = Math.hypot(dx, dy);
        if (L < 1e-9) return;
        const s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
        if (s <= 0.01 || s >= 0.99) return;
        let [nx, ny] = [-dy / L, dx / L];
        if (ny < 0) [nx, ny] = [-nx, -ny];
        if (ny < 0.5) return;
        const delta = (vx - ax) * nx + (vy - ay) * ny;
        if (delta <= PEAK_REACH) each(`${pi}:${bi}`, delta);
      });
  }

  private peakCache: { of: GroundSettings; peaks: [number, number][] } | null = null;

  /** The terrain's convex corners (where it turns downhill), counting the level ends. */
  private terrainPeaks(g: GroundSettings): [number, number][] {
    if (this.peakCache?.of === g) return this.peakCache.peaks;
    const p = g.points;
    const slope = (i: number) => (i < 0 || i >= p.length - 1 ? 0 : (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1e-9));
    const peaks = p.filter((_, i) => slope(i - 1) - slope(i) > 1e-3); // a real corner, not rounding in a straight run
    this.peakCache = { of: g, peaks };
    return peaks;
  }

  /**
   * After a step: drop contacts that have lifted off, start static friction for new ones, and
   * let a contact pushed past μ F_n slide, moving its anchor to where the friction limit holds.
   */
  updateContacts(h: number, w: number[] = [1 / 6, 1 / 3, 1 / 3, 1 / 6]) {
    const g = this.sim.ground;
    const P = this.sim.stageContactPower;
    this.sim.dissipated += w.reduce((s, x, k) => s + x * P[k], 0) * h;
    const motion = this.sim.contactMotion;
    motion.rolling = motion.slip = motion.scrape = 0;
    if (!g) {
      this.contacts.fill(null);
      this.diskContacts.clear();
      return;
    }
    const { n, sys, q, qd, pos, jac } = this.sim, { Jn, Jt, candidates, contacts, diskContacts } = this;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    const rate = (J: Float64Array) => {
      let v = 0;
      for (let m = 0; m < n; m++) v += J[m] * qd[m];
      return v;
    };
    if (diskContacts.size) {
      const live = new Set<string>();
      this.disks.forEach((dk, k) => {
        for (const ft of this.diskFeatures(k, g, 0)) {
          if (ft.gap >= 0) continue;
          live.add(ft.key);
          const st = diskContacts.get(ft.key);
          if (!st) continue;
          this.diskJacobians(k, ft.nx, ft.ny);
          const [vn, vt] = [rate(Jn), rate(Jt)];
          motion.slip = Math.max(motion.slip, Math.abs(vt));
          motion.rolling = Math.max(motion.rolling, Math.abs(vt - (dk.phi >= 0 ? dk.radius * qd[dk.phi] : 0))); // the centre's speed along the ground
          if (st.fresh) {
            st.fresh = false;
            this.sim.event('impact', -vn, st.mn);
          }
        }
      });
      for (const key of [...diskContacts.keys()]) if (!live.has(key)) diskContacts.delete(key);
    }
    candidates.forEach((c, ci) => {
      const st = contacts[ci];
      if (!st) return;
      const { gap, along } = this.contactGeometry(c, g);
      if (gap >= 0) {
        contacts[ci] = null;
        return;
      }
      if (st.fresh) {
        st.fresh = false;
        this.sim.event('impact', -rate(Jn), st.mn);
      }
      if (st.anchor === null) {
        st.anchor = along;
        return;
      }
      motion.scrape = Math.max(motion.scrape, Math.abs(rate(Jt)));
      let vn = 0;
      for (let m = 0; m < n; m++) vn += Jn[m] * qd[m];
      const w = CONTACT_OMEGA;
      const Fn = Math.max(0, st.mn * w * w * -gap - 2 * dampingRatio(g.restitution) * st.mn * w * vn);
      const lim = g.friction * Fn;
      const kt = st.mt * w * w;
      const spring = -kt * (along - st.anchor);
      if (Math.abs(spring) > lim) st.anchor = along + Math.sign(spring) * (lim / kt); // slide
    });
  }

  /** Stored energy of the ground contacts and slider stops, ½ k δ² each. */
  contactEnergy(): number {
    let V = 0;
    if (this.sim.sys.derivation.sliderStops.length) {
      this.sim.sys.stops(this.sim.q, this.sim.stops.stopBuf);
      this.sim.sys.derivation.sliderStops.forEach((_, k) =>
        this.sim.stops.stopDepths(k).forEach(([delta], end) => {
          const m = this.sim.stops.stopMass[2 * k + end];
          if (delta > 0 && m !== null) V += 0.5 * m * CONTACT_OMEGA * CONTACT_OMEGA * delta * delta;
        }),
      );
    }
    const g = this.sim.ground;
    if (!g) return V;
    const { sys, q, pos, jac } = this.sim, { candidates, contacts } = this;
    if (this.peakContacts.size) {
      sys.positions(q, pos);
      this.peakDepths(g, (key, delta) => {
        const m = this.peakContacts.get(key);
        if (m !== undefined && delta > 0) V += 0.5 * m * CONTACT_OMEGA * CONTACT_OMEGA * delta * delta;
      });
    }
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    candidates.forEach((c, ci) => {
      const st = contacts[ci];
      if (!st) return;
      const { gap } = this.contactGeometry(c, g);
      if (gap < 0) V += 0.5 * st.mn * CONTACT_OMEGA * CONTACT_OMEGA * gap * gap;
    });
    if (this.diskContacts.size)
      this.disks.forEach((_, k) => {
        for (const ft of this.diskFeatures(k, g, 0)) {
          const st = this.diskContacts.get(ft.key);
          if (st && ft.gap < 0) V += 0.5 * st.mn * CONTACT_OMEGA * CONTACT_OMEGA * ft.gap * ft.gap;
        }
      });
    return V;
  }

  /** Whether any point touches the ground or could reach it within the next step. */
  nearGround(h: number): boolean {
    const g = this.sim.ground!;
    if (this.contacts.some((c) => c) || this.peakContacts.size || this.diskContacts.size) return true;
    const { n, sys, q, qd, pos, jac } = this.sim, { Jn, candidates } = this;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    let nearPeak = false;
    this.peakDepths(g, (_, delta) => {
      if (delta > -0.01) nearPeak = true; // a bar within a centimetre of a peak
    });
    if (nearPeak) return true;
    const closing = () => {
      let vn = 0;
      for (let m = 0; m < n; m++) vn += Jn[m] * qd[m];
      return 2 * h * Math.max(0, -vn) + 1e-4;
    };
    const near = candidates.some((c) => this.contactGeometry(c, g).gap < closing());
    // a rim: any feature within reach, then whether it closes the gap within the step
    return (
      near ||
      this.disks.some((_, k) =>
        this.diskFeatures(k, g, 0.25).some((ft) => {
          this.diskJacobians(k, ft.nx, ft.ny);
          return ft.gap < closing();
        }),
      )
    );
  }

  constructor(private readonly sim: Simulator) {
    const sys = sim.sys;
    const { n } = sim.sys;
    const d = sim.sys.derivation;
    this.candidates = [...sys.pointIndex.values()].map((point) => ({ point }));
    this.disks = d.gearDisks.map((g) => ({ point: sys.pointIndex.get(g.center)!, phi: sys.gearCoord.get(g.id) ?? -1, radius: g.radius }));
    this.diskGear = d.gearDisks.map((g) => g.id);
    this.contacts = this.candidates.map(() => null);
    const seen = new Set<number>();
    this.bars = d.joints.flatMap((j) =>
          j.bars.flatMap((b) => {
            if (seen.has(b.link)) return [];
            seen.add(b.link);
            return [{ ia: sys.pointIndex.get(b.a)!, ib: sys.pointIndex.get(b.b)!, link: b.link }];
          }),
        );
    this.Jn = new Float64Array(n);
    this.Jt = new Float64Array(n);
  }
}
