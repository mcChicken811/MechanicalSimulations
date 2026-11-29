import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
// src/mechanics/model.ts
/** The rail a joint slides on, if any: its own slide, or a lockX / lockY ground rail. */
function railOf(p) {
	if (p.slide) return p.slide;
	if (p.kind === "lockX") return {
		on: null,
		angle: 90
	};
	if (p.kind === "lockY") return {
		on: null,
		angle: 0
	};
	return null;
}
/** A propeller's aerodynamic coefficients, defaults filled in. */
function propellerAero(p) {
	return {
		hand: p.hand ?? 1,
		ct: p.ct ?? .1,
		cq: p.cq ?? .007,
		j0: p.j0 ?? .7,
		ch: p.ch ?? .05,
		rho: p.rho ?? 1.225
	};
}
/** Fraction of a propeller's mass in its hub (a disk of radius 0.12 R); the rest is in the blades. */
var PROPELLER_HUB = {
	mass: .2,
	radius: .12,
	chord: .16
};
/**
* A propeller's principal moments of inertia about its centre: I₁ about the spin axis, I₂ about
* blade 1 (at φ = 0 lying along the blade line in the plane) and I₃ about the third axis (out of
* the plane at φ = 0). Blades are uniform rods from the centre to the tip, the hub a thin disk;
* a motor adds its housing (a disk of radius 0.15 R across the axis) to the hub. Blades have
* a chord of 0.16 R. With three or more blades I₂ = I₃; with two, I₂ is small (the hub and the
* blades' chord), so the rotor's yaw inertia I₂ sin²φ + I₃ cos²φ swings widely as it spins.
*/
function propellerInertia(g) {
	const R = g.radius;
	const mb = g.mass * (1 - PROPELLER_HUB.mass);
	const mh = g.mass * PROPELLER_HUB.mass;
	const rh = PROPELLER_HUB.radius * R;
	const I1 = mb * R * R / 3 + .5 * mh * rh * rh;
	const hubT = .25 * mh * rh * rh;
	const motor = g.motor ? .25 * (g.motor.mass ?? .5) * (.15 * R) ** 2 : 0;
	const N = g.propeller?.blades ?? 2;
	const chord = mb * (PROPELLER_HUB.chord * R) ** 2 / 12;
	const [b2, b3] = N === 2 ? [chord, mb * R * R / 3] : [mb * R * R / 6 + chord / 2, mb * R * R / 6 + chord / 2];
	return {
		I1,
		I2: b2 + hubT + motor,
		I3: b3 + hubT + motor
	};
}
/** "C1". */
function chipLabel(id) {
	return `C${id + 1}`;
}
/**
* A wire's name among its chip's topics: its own, or from what it reaches (`motor_g3`, `pid_g3`,
* `joint_a`, `bar_2`, `gear_g1`), with `_2`, `_3` … where two of a chip's wires would share one.
* Names keep to ROS's letters, digits and underscores.
*/
function wireName(d, w) {
	const base = (x) => {
		if (x.name) return x.name;
		const t = x.to;
		if (t.kind === "motor") return `motor_g${gearLabel(t.gear)}`;
		if (t.kind === "pid") return `pid_g${gearLabel(t.gear)}`;
		if (t.body.kind === "point") return `joint_${pointLabel(t.body.id).toLowerCase()}`;
		if (t.body.kind === "link") return `${d.links.find((l) => l.id === t.body.id)?.rack ? "rack" : "bar"}_${linkLabel(t.body.id)}`;
		const g = d.gears.find((x) => x.id === t.body.id);
		return g?.propeller ? `propeller_p${gearLabel(t.body.id)}` : g?.wheel ? `wheel_w${gearLabel(t.body.id)}` : `gear_g${gearLabel(t.body.id)}`;
	};
	const mine = (d.wires ?? []).filter((x) => x.chip === w.chip).sort((a, b) => a.id - b.id);
	const name = base(w);
	const k = mine.filter((x) => base(x) === name).findIndex((x) => x.id === w.id);
	return k > 0 ? `${name}_${k + 1}` : name;
}
/** Factor from SI (m, rad, rad/s) to the display unit. */
var QUANTITY_SCALE = {
	x: 1,
	y: 1,
	angle: 180 / Math.PI,
	vx: 1,
	vy: 1,
	omega: 180 / Math.PI,
	spin: 60 / (2 * Math.PI)
};
/** Whether a quantity is a rate (its own derivative is not measured directly). */
var QUANTITY_IS_RATE = {
	x: false,
	y: false,
	angle: false,
	vx: true,
	vy: true,
	omega: true,
	spin: true
};
/** A PID controller's target now. */
function pidTarget(pid) {
	return pid.offset + (pid.lever ? pid.lever.position * pid.lever.scale : 0);
}
/** The torque a motor applies at rest: its lever's setting if it has one. */
function motorTorque(m, chipDriven = false) {
	if (m.pid || chipDriven) return 0;
	return m.lever ? m.lever.position * m.lever.scale : m.torque;
}
/** Radius of a motor's housing, as a disk for its inertia (m). */
var motorHousingRadius = (g) => .6 * g.radius;
var sameBody = (x, y) => x.kind === y.kind && x.id === y.id;
/** "bar 3", "rack 2" or "gear g1". */
function bodyName(d, ref) {
	if (ref.kind === "gear") return gearName(d, ref.id);
	if (ref.kind === "motor") return d.gears.find((g) => g.id === ref.id)?.propeller ? gearName(d, ref.id) : `motor M${gearLabel(ref.id)}`;
	return `${d.links.find((l) => l.id === ref.id)?.rack ? "rack" : "bar"} ${linkLabel(ref.id)}`;
}
/** A straight ground through (0, y) rising at `slopeDeg`, as `n` waypoints from x0 to x1. */
function straightGround(y, slopeDeg, x0, x1, n, restitution, friction) {
	const t = Math.tan(slopeDeg * Math.PI / 180);
	return {
		points: Array.from({ length: n }, (_, i) => {
			const x = x0 + (x1 - x0) * i / (n - 1);
			return [+x.toFixed(4), +(y + t * x).toFixed(4)];
		}),
		restitution,
		friction
	};
}
/**
* Designs saved with the old Fix angle tool: each fixed angle becomes a join of its two bars
* (the same thing for bars sharing a joint; bars apart become rigidly fixed to each other
* rather than only kept at their angle). Returns how many were converted.
*/
function anglesToJoins(d) {
	const old = Array.isArray(d.angles) ? d.angles : [];
	delete d.angles;
	let n = 0;
	d.joins ??= [];
	for (const a of old) {
		if (a.a === a.b || !d.links.some((l) => l.id === a.a) || !d.links.some((l) => l.id === a.b)) continue;
		const [ra, rb] = [{
			kind: "link",
			id: a.a
		}, {
			kind: "link",
			id: a.b
		}];
		if (d.joins.some((j) => sameBody(j.a, ra) && sameBody(j.b, rb) || sameBody(j.a, rb) && sameBody(j.b, ra))) continue;
		d.joins.push({
			id: nextId(d.joins),
			a: ra,
			b: rb
		});
		n++;
	}
	return n;
}
function pointLabel(id) {
	return id < 26 ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[id] : `P${id}`;
}
function linkLabel(id) {
	return `${id + 1}`;
}
function nextId(items) {
	return items.reduce((m, it) => Math.max(m, it.id + 1), 0);
}
function gearLabel(id) {
	return `${id + 1}`;
}
/** "gear g3" or "wheel w3". */
function gearName(d, id) {
	const g = d.gears.find((x) => x.id === id);
	return g?.propeller ? `propeller P${gearLabel(id)}` : g?.wheel ? `wheel w${gearLabel(id)}` : `gear g${gearLabel(id)}`;
}
/** Module (pitch diameter per tooth, m) used to choose a tooth count from a radius. */
var GEAR_MODULE = .03;
function teethForRadius(radius) {
	return Math.max(6, Math.round(2 * radius / GEAR_MODULE));
}
function springLabel(id) {
	return `${id + 1}`;
}
// src/mechanics/chips/wiring.ts
/** Whether a body a chip can sit on is in the design (a housing: its gear has a motor). */
function chipBodyExists(d, ref) {
	if (ref.kind === "link") return d.links.some((l) => l.id === ref.id);
	const g = d.gears.find((x) => x.id === ref.id);
	return !!g && (ref.kind === "gear" || !!g.motor);
}
/** Whether what a wire's far end is on is in the design. */
function wireEndExists(d, w) {
	const t = w.to;
	if (t.kind === "motor") return !!d.gears.find((g) => g.id === t.gear)?.motor;
	if (t.kind === "pid") return !!d.gears.find((g) => g.id === t.gear)?.motor?.pid;
	if (t.body.kind === "point") return d.points.some((p) => p.id === t.body.id);
	return chipBodyExists(d, {
		kind: t.body.kind,
		id: t.body.id
	});
}
/**
* Drop chips on bodies that are gone and wires whose chip or end is gone; then keep one driver per
* motor (a motor with a PID controller is driven by the controller, so its motor wire goes) and
* one chip per PID controller. Returns whether anything changed.
*/
function pruneChips(d) {
	const before = (d.chips?.length ?? 0) + (d.wires?.length ?? 0);
	if (!d.chips?.length && !d.wires?.length) return false;
	d.chips = (d.chips ?? []).filter((c) => !c.on || chipBodyExists(d, c.on));
	const chips = new Set(d.chips.map((c) => c.id));
	const driven = /* @__PURE__ */ new Set();
	d.wires = (d.wires ?? []).filter((w) => {
		if (!chips.has(w.chip) || !wireEndExists(d, w)) return false;
		if (w.to.kind === "sensor") return true;
		if (w.to.kind === "motor" && d.gears.find((g) => g.id === w.to.gear)?.motor?.pid) return false;
		const key = `${w.to.kind}:${w.to.gear}`;
		if (driven.has(key)) return false;
		driven.add(key);
		return true;
	});
	return d.chips.length + d.wires.length !== before;
}
// src/ui/presets.ts
/**
* The example mechanisms in the gallery, each built as a Design with its description and the settings it needs.
*
* @module
*/
var pt = (id, x, y, kind = "free", mass = 0) => ({
	id,
	x,
	y,
	kind,
	mass
});
var bars = (pairs, mass = 1) => pairs.map(([a, b], id) => ({
	id,
	a,
	b,
	mass
}));
var gear = (id, center, radius, mass, locked = false) => ({
	id,
	center,
	radius,
	teeth: teethForRadius(radius),
	mass,
	locked
});
/** A joint pinned onto a gear. */
var pin = (id, x, y, gearId) => ({
	id,
	x,
	y,
	kind: "free",
	mass: 0,
	gear: gearId
});
var spring = (id, a, b, k, rest) => ({
	id,
	a,
	b,
	k,
	rest
});
/** Bars with individual masses: [a, b, mass]. */
var barsM = (list) => list.map(([a, b, mass], id) => ({
	id,
	a,
	b,
	mass
}));
var weighted = (p, mass) => ({
	...p,
	mass
});
/** Intersection of circle (c1, r1) and circle (c2, r2); `pick` chooses between the two solutions. */
function circleIntersect(c1, r1, c2, r2, pick) {
	const dx = c2[0] - c1[0];
	const dy = c2[1] - c1[1];
	const D = Math.hypot(dx, dy);
	const A = (r1 * r1 - r2 * r2 + D * D) / (2 * D);
	const H = Math.sqrt(Math.max(r1 * r1 - A * A, 0));
	const mx = c1[0] + A * dx / D;
	const my = c1[1] + A * dy / D;
	return pick([mx - H * dy / D, my + H * dx / D], [mx + H * dy / D, my - H * dx / D]);
}
var upper = (u, v) => u[1] > v[1] ? u : v;
var nearest = (ref) => (u, v) => Math.hypot(u[0] - ref[0], u[1] - ref[1]) < Math.hypot(v[0] - ref[0], v[1] - ref[1]) ? u : v;
var rotateAbout = (c, p, a) => [c[0] + (p[0] - c[0]) * Math.cos(a) - (p[1] - c[1]) * Math.sin(a), c[1] + (p[0] - c[0]) * Math.sin(a) + (p[1] - c[1]) * Math.cos(a)];
var lower = (u, v) => u[1] < v[1] ? u : v;
var outer = (u, v) => u[0] < v[0] ? u : v;
/**
* One leg of Theo Jansen's Strandbeest (Jansen's linkage), built from his "holy numbers"
* (lengths in units of 1 cm here, so the leg is about 0.9 m tall):
*   a = 38, l = 7.8  frame: the second ground pivot G sits at (−a, −l) from the crank axle O
*   m = 15           crank          O – J1
*   j = 50, b = 41.5 upper bars     J1 – J2, G – J2
*   e = 55.8, d = 40.1  rocker triangle with b: J2 – J3, G – J3
*   k = 61.9, c = 39.3  lower bars  J1 – J4, G – J4
*   f = 39.4         J3 – J5
*   g = 36.7, h = 65.7, i = 49  foot triangle J4 – J5 – foot
* Topology from J. Wang, arXiv:2606.22129, §2. Joints are placed by circle intersection
* at the starting crank angle, so every bar has exactly its holy-number length.
*/
function jansenLeg(crankAngle = Math.PI / 2) {
	const s = .01;
	const [a, b, c, d, e, f, g, h, i, j, k, l, m] = [
		38,
		41.5,
		39.3,
		40.1,
		55.8,
		39.4,
		36.7,
		65.7,
		49,
		50,
		61.9,
		7.8,
		15
	].map((v) => v * s);
	const O = [0, 0];
	const G = [-a, -l];
	const J1 = [m * Math.cos(crankAngle), m * Math.sin(crankAngle)];
	const J2 = circleIntersect(J1, j, G, b, upper);
	const J3 = circleIntersect(J2, e, G, d, outer);
	const J4 = circleIntersect(J1, k, G, c, lower);
	const J5 = circleIntersect(J3, f, J4, g, outer);
	const foot = circleIntersect(J4, i, J5, h, lower);
	const lift = .5;
	const at = (id, [x, y], kind = "free") => pt(id, x, y + lift, kind);
	return {
		points: [
			at(0, O, "fixed"),
			at(1, J1),
			at(2, J2),
			at(3, J3),
			at(4, J4),
			at(5, J5),
			at(6, foot),
			at(7, G, "fixed")
		],
		links: bars([
			[0, 1],
			[1, 2],
			[7, 2],
			[2, 3],
			[7, 3],
			[1, 4],
			[7, 4],
			[3, 5],
			[4, 5],
			[4, 6],
			[5, 6]
		], .2),
		springs: [],
		gears: [],
		meshes: [],
		rackMeshes: []
	};
}
/**
* The Strandbeest leg with its crank driven: a motor on a gear fixed to the crank (the gear is
* joined to the crank bar) turns it against gravity, and the foot traces Jansen's flat-bottomed
* walking path. Select the foot (joint G) before Play to draw it. The motor gives 3 N·m at rest
* and none at 60 rpm, so the crank settles near the speed where the two balance.
*/
function drivenJansenLeg() {
	return {
		...jansenLeg(),
		gears: [{
			...gear(0, 0, .12, .5),
			motor: {
				torque: 3,
				noLoadRpm: 60
			}
		}],
		joins: [{
			id: 0,
			a: {
				kind: "link",
				id: 0
			},
			b: {
				kind: "gear",
				id: 0
			}
		}]
	};
}
/**
* The crank-and-slotted-lever quick-return mechanism, as in a shaping machine. A motor turns
* the crank; its pin slides in the slot of a lever pivoted below (a rail fixed to the lever,
* turning with it), and the lever's top drives the ram along its guide (a ground rail). The
* crank pin spends longer on the far side of its circle, so the ram's cutting stroke is slower
* than its return.
*/
function quickReturn() {
	const crank = .12;
	const O = [0, 0];
	const Q = [0, -.35];
	const a0 = 30 * Math.PI / 180;
	const Pp = [O[0] + crank * Math.cos(a0), O[1] + crank * Math.sin(a0)];
	const lever = Math.atan2(Pp[1] - Q[1], Pp[0] - Q[0]);
	const R = [Q[0] + .7 * Math.cos(lever), Q[1] + .7 * Math.sin(lever)];
	const ramY = .4;
	const S = [R[0] + Math.sqrt(.3 ** 2 - (ramY - R[1]) ** 2), ramY];
	return {
		points: [
			pt(0, ...O, "fixed"),
			{
				...pt(1, ...Pp),
				slide: {
					on: {
						kind: "link",
						id: 1
					},
					angle: lever * 180 / Math.PI
				}
			},
			pt(2, ...Q, "fixed"),
			pt(3, ...R),
			{
				...pt(4, ...S, "free", 1),
				slide: {
					on: null,
					angle: 0
				}
			}
		],
		links: barsM([
			[
				0,
				1,
				.2
			],
			[
				2,
				3,
				.6
			],
			[
				3,
				4,
				.2
			]
		]),
		springs: [],
		gears: [{
			...gear(0, 0, .08, .4),
			motor: {
				torque: 2,
				noLoadRpm: 60
			}
		}],
		meshes: [],
		rackMeshes: [],
		joins: [{
			id: 0,
			a: {
				kind: "link",
				id: 0
			},
			b: {
				kind: "gear",
				id: 0
			}
		}]
	};
}
/**
* A simple Strandbeest: four Jansen legs one after another, each crank a quarter turn behind
* the one before, so the four legs step in turn through the cycle. Every crank carries a gear (joined to it), and the gears are linked by coupling rods
* between pins at the same place on each gear, so each pair of gears forms a parallelogram and
* all four cranks turn together, like the side rods of a locomotive. A motor on the last
* gear drives the whole beest. The frame is held still, so the legs step in place.
*/
function strandbeest(legs = 4, spacing = 1.1) {
	const points = [];
	const links = [];
	const gears = [];
	const joins = [];
	const pinR = .08;
	const pinAngle = Math.PI / 4;
	for (let i = 0; i < legs; i++) {
		const leg = jansenLeg(Math.PI / 2 + i * Math.PI / 2);
		const dp = points.length;
		const dl = links.length;
		const dx = i * spacing;
		for (const p of leg.points) points.push({
			...p,
			id: p.id + dp,
			x: p.x + dx
		});
		for (const l of leg.links) links.push({
			...l,
			id: l.id + dl,
			a: l.a + dp,
			b: l.b + dp
		});
		const axle = dp;
		gears.push({
			...gear(i, axle, .12, .4),
			...i === legs - 1 ? { motor: {
				torque: 8,
				noLoadRpm: 40
			} } : {}
		});
		joins.push({
			id: i,
			a: {
				kind: "link",
				id: dl
			},
			b: {
				kind: "gear",
				id: i
			}
		});
	}
	const pinIds = gears.map((g) => {
		const c = points.find((p) => p.id === g.center);
		const id = points.length;
		points.push(pin(id, c.x + pinR * Math.cos(pinAngle), c.y + pinR * Math.sin(pinAngle), g.id));
		return id;
	});
	for (let i = 0; i + 1 < pinIds.length; i++) links.push({
		id: links.length,
		a: pinIds[i],
		b: pinIds[i + 1],
		mass: .2
	});
	return {
		points,
		links,
		springs: [],
		gears,
		meshes: [],
		rackMeshes: [],
		joins
	};
}
/**
* Rack-and-pinion steering, seen from above. The steering-column pinion moves the rack
* sideways on its rails; tie rods push the steering arms, turning each wheel's knuckle about
* its kingpin. The arms point inwards (Ackermann geometry), so the inner wheel turns more.
* Two pre-tensioned springs stand in for the self-centring of the tyres. The rack starts
* shifted 6 cm to the right, so the wheels start turned and swing back through centre.
*/
function steering(shift = .06) {
	const R = .25;
	const A0 = [-.45, 0];
	const B0 = [.45, 0];
	const side = (s) => {
		const K = [.85 * s, .3];
		const C0 = [.72 * s, .05];
		const W0 = [.85 * s, .65];
		const end = s < 0 ? A0 : B0;
		const arm = Math.hypot(C0[0] - K[0], C0[1] - K[1]);
		const tie = Math.hypot(C0[0] - end[0], C0[1] - end[1]);
		const C = circleIntersect(K, arm, [end[0] + shift, end[1]], tie, nearest(C0));
		return {
			K,
			C,
			W: rotateAbout(K, W0, Math.atan2(C[1] - K[1], C[0] - K[0]) - Math.atan2(C0[1] - K[1], C0[0] - K[0]))
		};
	};
	const L = side(-1);
	const Rt = side(1);
	return {
		points: [
			pt(0, 0, R, "fixed"),
			pt(1, A0[0] + shift, 0, "lockY"),
			pt(2, B0[0] + shift, 0, "lockY"),
			pt(3, ...L.K, "fixed"),
			pt(4, ...L.C),
			pt(5, ...L.W),
			pt(6, ...Rt.K, "fixed"),
			pt(7, ...Rt.C),
			pt(8, ...Rt.W),
			pt(9, -.45, -.4, "fixed"),
			pt(10, .45, -.4, "fixed")
		],
		links: [{
			id: 0,
			a: 1,
			b: 2,
			mass: 1,
			rack: 1
		}, ...barsM([
			[
				1,
				4,
				.2
			],
			[
				2,
				7,
				.2
			],
			[
				3,
				4,
				.3
			],
			[
				3,
				5,
				2
			],
			[
				4,
				5,
				.1
			],
			[
				6,
				7,
				.3
			],
			[
				6,
				8,
				2
			],
			[
				7,
				8,
				.1
			]
		]).map((l) => ({
			...l,
			id: l.id + 1
		}))],
		springs: [spring(0, 1, 9, 60, .25), spring(1, 2, 10, 60, .25)],
		gears: [gear(0, 0, R, 1)],
		meshes: [],
		rackMeshes: [{
			id: 0,
			gear: 0,
			rack: 0
		}]
	};
}
/**
* Trapezoid (Ackermann) steering of a beam axle, seen from above. The two steering arms
* point back and inwards, so with the tie rod they form a trapezoid. When the wheels turn,
* the inner wheel turns more than the outer one, and the lines of their axles meet close to
* the line of the rear axle (marked by its two hubs), so no tyre has to slip sideways. The steering box turns the pitman arm, and the drag link pushes the left arm.
* Two pre-tensioned springs on the pitman arm stand in for the self-centring of the tyres;
* the pitman arm starts turned by `turn`, so the wheels swing back and forth through centre.
*/
function trapezoidSteering(turn = 20 * Math.PI / 180) {
	const track = .8;
	const axleY = .3;
	const rearY = -1.3;
	const armLen = .18;
	const beta = 35 * Math.PI / 180;
	const knuckle = (s) => {
		const K = [track * s, axleY];
		return {
			K,
			C0: [K[0] - s * armLen * Math.sin(beta), K[1] - armLen * Math.cos(beta)],
			W0: [K[0], .6],
			B0: [K[0], 0]
		};
	};
	const L = knuckle(-1);
	const R = knuckle(1);
	const drag = .4;
	const armDir = [(L.C0[0] - L.K[0]) / armLen, (L.C0[1] - L.K[1]) / armLen];
	const Q0 = [L.C0[0] - drag * armDir[1], L.C0[1] + drag * armDir[0]];
	const S = [Q0[0], Q0[1] + .2];
	const tie = Math.hypot(R.C0[0] - L.C0[0], R.C0[1] - L.C0[1]);
	const angle = (K, C) => Math.atan2(C[1] - K[1], C[0] - K[0]);
	const Q = rotateAbout(S, Q0, turn);
	const CL = circleIntersect(L.K, armLen, Q, drag, nearest(L.C0));
	const CR = circleIntersect(R.K, armLen, CL, tie, nearest(R.C0));
	const turnL = angle(L.K, CL) - angle(L.K, L.C0);
	const turnR = angle(R.K, CR) - angle(R.K, R.C0);
	const [WL, BL] = [rotateAbout(L.K, L.W0, turnL), rotateAbout(L.K, L.B0, turnL)];
	const [WR, BR] = [rotateAbout(R.K, R.W0, turnR), rotateAbout(R.K, R.B0, turnR)];
	return {
		points: [
			pt(0, ...L.K, "fixed"),
			pt(1, ...CL),
			pt(2, ...WL),
			pt(3, ...R.K, "fixed"),
			pt(4, ...CR),
			pt(5, ...WR),
			pt(6, ...S, "fixed"),
			pt(7, ...Q),
			pt(8, Q0[0] - .4, Q0[1], "fixed"),
			pt(9, Q0[0] + .4, Q0[1], "fixed"),
			pt(10, -.8, rearY, "fixed"),
			pt(11, track, rearY, "fixed"),
			pt(12, ...BL),
			pt(13, ...BR)
		],
		links: barsM([
			[
				0,
				1,
				.3
			],
			[
				0,
				2,
				1
			],
			[
				0,
				12,
				1
			],
			[
				1,
				2,
				.05
			],
			[
				1,
				12,
				.05
			],
			[
				3,
				4,
				.3
			],
			[
				3,
				5,
				1
			],
			[
				3,
				13,
				1
			],
			[
				4,
				5,
				.05
			],
			[
				4,
				13,
				.05
			],
			[
				1,
				4,
				.4
			],
			[
				6,
				7,
				.3
			],
			[
				7,
				1,
				.3
			]
		]),
		springs: [spring(0, 7, 8, 60, .25), spring(1, 7, 9, 60, .25)],
		gears: [],
		meshes: [],
		rackMeshes: []
	};
}
/**
* A human leg in its swing phase, seen from the side (walking to the right), hanging from a
* hip held still. Literature it is built from:
*
* - Knee: the crossed four-bar linkage of O'Connor, Shercliff, Biden & Goodfellow, "The geometry
*   of the knee in the sagittal plane", Proc. IMechE H 203 (1989) 223–233. The isometric fibres
*   of the cruciate ligaments and the two bones are the four links. Sagittal lengths: ACL
*   29.9 mm, PCL 32.2 mm, femoral link 12.8 mm, tibial link 30.5 mm, as tabulated by Hernaiz
*   Alzamora et al., "Anthropometry of the cruciate ligaments of the knee: MRI study of the
*   human four-bar linkage device", Eur. J. Anat. 21 (2017) 1–11. The flexion axis passes
*   where the two ligaments cross, so it rolls back as the knee bends.
* - At full extension the ACL rises at 45° from the tibial link, within the 40–55° range of
*   sagittal ACL angles measured on MRI. The tibial link slopes down 10° towards the back, as
*   the PCL inserts low on the back of the tibia.
* - Segments: Winter, "Biomechanics and Motor Control of Human Movement" (after Drillis &
*   Contini, 1966) for a 1.75 m, 70 kg adult. Thigh 0.245 H, shank 0.246 H, foot 0.152 H long,
*   ankle 0.039 H above the sole; masses thigh 0.100 M, shank 0.0465 M, foot 0.0145 M, centres
*   of mass 0.433 of the length from the hip and from the knee.
* - Swing: Mochon & McMahon, "Ballistic walking", J. Biomech. 13 (1980) 49–57, showed that the
*   swing leg moves much like a passive double pendulum under gravity, with the foot held at
*   the ankle. Here the foot is joined to the shank, and the leg starts at rest at toe-off,
*   hip extended by `hipExt` and knee bent by `kneeFlex`, then swings forward.
* - Extension stop: the posterior capsule is a tension-only spring, taut exactly at full
*   extension and slack in flexion, from above the back of the femoral condyles to the back of
*   the tibia. Its stiffness, 200 N/mm, is of the order of a knee ligament's (the ACL's is
*   about 240 N/mm, Woo et al., Am. J. Sports Med. 19 (1991) 217–225). Without it the
*   cruciate linkage alone would let the knee swing on into hyperextension.
*
* Each bone is a uniform bar plus a point mass at its upper end, sized so the bone's mass and
* centre of mass match Winter: a bar of 0.866 m puts the centre at 0.433 L, and its moment of
* inertia about the upper joint, m L²/3 · 0.866, is within 1% (thigh) and 4% (shank) of his.
* The femur and the tibia are each a long bar joined to the short link between the ligament
* attachments, so they show as one colour per bone.
*/
function humanLeg(hipExt = 15 * Math.PI / 180, kneeFlex = 40 * Math.PI / 180) {
	const H = 1.75;
	const M = 70;
	const [thighL, shankL, footL, ankleH] = [
		.245 * H,
		.246 * H,
		.152 * H,
		.039 * H
	];
	const [thighM, shankM, footM] = [
		.1 * M,
		.0465 * M,
		.0145 * M
	];
	const [ACL, PCL, FEM, TIB] = [
		.0299,
		.0322,
		.0128,
		.0305
	];
	const deg = Math.PI / 180;
	const TA = [.015, 0];
	const TP = [TA[0] - TIB * Math.cos(10 * deg), TA[1] - TIB * Math.sin(10 * deg)];
	const FA0 = [TA[0] + ACL * Math.cos(Math.PI - 45 * deg), TA[1] + ACL * Math.sin(Math.PI - 45 * deg)];
	const front = (u, v) => u[0] > v[0] ? u : v;
	const FP0 = circleIntersect(FA0, FEM, TP, PCL, front);
	const hip0 = [0, thighL];
	const ankle = [0, -shankL];
	const heel = [-.05, -shankL - ankleH];
	const toe = [heel[0] + footL, heel[1]];
	const capF = [-.035, .045];
	const capT = [-.03, -.02];
	const capRest = Math.hypot(capF[0] - capT[0], capF[1] - capT[1]);
	const femurAt = (delta) => {
		const FA = rotateAbout(TA, FA0, delta);
		const FP = circleIntersect(FA, FEM, TP, PCL, nearest(FP0));
		const turn = Math.atan2(FP[1] - FA[1], FP[0] - FA[0]) - Math.atan2(FP0[1] - FA0[1], FP0[0] - FA0[0]);
		const move = (p) => {
			const r = rotateAbout(FA0, p, turn);
			return [r[0] + FA[0] - FA0[0], r[1] + FA[1] - FA0[1]];
		};
		return {
			FA,
			FP,
			turn,
			hip: move(hip0),
			capF: move(capF)
		};
	};
	let [lo, hi] = [0, Math.PI / 2];
	for (let i = 0; i < 60; i++) {
		const mid = (lo + hi) / 2;
		if (femurAt(mid).turn < kneeFlex) lo = mid;
		else hi = mid;
	}
	const knee = femurAt(lo);
	const thighDir = Math.atan2(TA[1] - knee.hip[1], TA[0] - knee.hip[0]);
	const spin = -Math.PI / 2 - hipExt - thighDir;
	const place = (p) => {
		const r = rotateAbout(knee.hip, p, spin);
		return [r[0] - knee.hip[0], r[1] - knee.hip[1] + 1];
	};
	const at = (id, p, mass = 0, kind = "free") => {
		const [x, y] = place(p);
		return pt(id, x, y, kind, mass);
	};
	return {
		points: [
			at(0, knee.hip, 0, "fixed"),
			at(1, knee.FA),
			at(2, knee.FP),
			at(3, TA, .134 * shankM),
			at(4, TP),
			at(5, ankle),
			at(6, heel),
			at(7, toe),
			at(8, knee.capF),
			at(9, capT)
		],
		links: barsM([
			[
				0,
				1,
				.866 * thighM
			],
			[
				1,
				2,
				.01
			],
			[
				3,
				1,
				.002
			],
			[
				4,
				2,
				.002
			],
			[
				3,
				4,
				.01
			],
			[
				3,
				5,
				.866 * shankM
			],
			[
				5,
				6,
				.25 * footM
			],
			[
				6,
				7,
				.75 * footM
			],
			[
				1,
				8,
				.002
			],
			[
				4,
				9,
				.002
			]
		]),
		springs: [{
			id: 0,
			a: 8,
			b: 9,
			k: 2e5,
			rest: capRest,
			tensionOnly: true
		}],
		gears: [],
		meshes: [],
		rackMeshes: [],
		joins: [
			{
				id: 0,
				a: {
					kind: "link",
					id: 0
				},
				b: {
					kind: "link",
					id: 1
				}
			},
			{
				id: 1,
				a: {
					kind: "link",
					id: 5
				},
				b: {
					kind: "link",
					id: 4
				}
			},
			{
				id: 2,
				a: {
					kind: "link",
					id: 5
				},
				b: {
					kind: "link",
					id: 6
				}
			},
			{
				id: 3,
				a: {
					kind: "link",
					id: 6
				},
				b: {
					kind: "link",
					id: 7
				}
			},
			{
				id: 4,
				a: {
					kind: "link",
					id: 0
				},
				b: {
					kind: "link",
					id: 8
				}
			},
			{
				id: 5,
				a: {
					kind: "link",
					id: 5
				},
				b: {
					kind: "link",
					id: 9
				}
			}
		]
	};
}
/**
* A whole human hand, flattened into the plane of the palm (palm towards you, hanging from
* the wrist): the "planar hand" of grasping and robotics papers. Every digit bends at each of
* its joints, but within the drawing plane: the fingers curl towards the thumb and the thumb
* towards the fingers, as they would to pinch. Literature it is built from:
*
* - Bone lengths and widths: Table II of Cerruti, Chablat, Gouaillier & Sakka, "Design method
*   for an anthropomorphic hand able to gesture and grasp", IEEE ICRA 2015 (arXiv:1504.01151),
*   derived there from human hand proportions (Davidoff & Freivalds 1993; Chao et al. 1989).
* - Knuckles: their Table III positions and angles of the finger bases (MCP joints) in the
*   palm, on Isobe's arc about the middle finger's MCP joint.
* - Size: their hand (wrist to middle fingertip 127.5 mm, for a child-sized robot) is scaled
*   to a 19 cm adult hand. They assume bone proportions are the same at any hand size.
* - Thumb: the metacarpal leaves the palm at their 45°, 12 mm from the wrist. Its base sits on
*   the radial edge of the wrist, 20 mm from the midline, because in this flattened view their
*   base (under the palm) would lie on top of the palm.
* - Masses: as in Tsakonas et al., Healthc. Technol. Lett. 13 (2026) e70078. Each phalanx is a
*   uniform cylinder of the width above, and the palm a block 30 mm thick, all at Dempster's hand
*   density of 1.16 g/cm³. That gives 0.55 kg (palm 0.30 kg): a little heavy next to Winter's
*   0.6% of body mass (0.42 kg at 70 kg), as full-width cylinders overestimate the fingers.
* - Joint stops: each joint's volar plate is a tension-only spring on the flexion side, which
*   goes taut when the joint straightens. It runs from the bone before the joint (for the
*   knuckles, a point on the metacarpal 35 mm back, in line with the finger). Stiffness
*   10 N/mm, and 40 N/mm at the finger knuckles, which carry a whole finger's momentum. Passive hyperextension allowed: MCP 20°, DIP and thumb
*   IP 5–10°, PIP and thumb MCP 0°. The wrist's collateral ligaments limit its side tilt to 20°
*   radial and 30° ulnar. Flexion is not limited.
* - Start: the fingers in a relaxed cascade, each more bent than the one before, from index to
*   little. Tissue damping comes from the preset's air drag.
*/
function humanHand() {
	const s = .19 / .1275;
	const mm = (v) => v / 1e3 * s;
	const rho = 1160;
	const deg = Math.PI / 180;
	const fromTheirs = (x, y) => [-mm(y), -mm(x)];
	const dirOf = (alpha) => Math.atan2(-Math.cos(alpha * deg), -Math.sin(alpha * deg));
	const cylinder = (len, width) => Math.PI * rho * (mm(width) / 2) ** 2 * mm(len);
	const points = [];
	const links = [];
	const springs = [];
	const joins = [];
	const add = (p, kind = "free") => {
		points.push(pt(points.length, p[0], p[1], kind));
		return points.length - 1;
	};
	const bar = (a, b, mass) => {
		links.push({
			id: links.length,
			a,
			b,
			mass
		});
		return links.length - 1;
	};
	const join = (a, b) => joins.push({
		id: joins.length,
		a: {
			kind: "link",
			id: a
		},
		b: {
			kind: "link",
			id: b
		}
	});
	const at = (id) => [points[id].x, points[id].y];
	const unit = (a) => [Math.cos(a), Math.sin(a)];
	const wrist = add([0, 0], "fixed");
	const fingers = [
		{
			base: [59.3, 18.1],
			alpha: 7.03,
			len: [
				26.4,
				17.1,
				16.8
			],
			width: [
				15,
				14,
				13
			],
			flex: [
				20,
				30,
				15
			]
		},
		{
			base: [60.5, 0],
			alpha: 0,
			len: [
				29.7,
				19.1,
				18.2
			],
			width: [
				15,
				14,
				13
			],
			flex: [
				25,
				35,
				15
			]
		},
		{
			base: [56.1, -17.2],
			alpha: -5.1,
			len: [
				26.9,
				18.5,
				18.1
			],
			width: [
				15,
				14,
				13
			],
			flex: [
				30,
				40,
				20
			]
		},
		{
			base: [46.1, -31.1],
			alpha: -7.27,
			len: [
				21.4,
				13.1,
				15.7
			],
			width: [
				13,
				12,
				11
			],
			flex: [
				35,
				45,
				20
			]
		}
	];
	const thumb = {
		base: [12, 20],
		alpha: 45,
		len: [
			30.8,
			22.6,
			20.7
		],
		width: [
			25,
			16,
			16
		],
		flex: [
			0,
			10,
			10
		]
	};
	const palmMass = mm(60.5) * mm(64.2) * .03 * rho;
	const palmBars = [];
	const digitBase = (d) => add(fromTheirs(d.base[0], d.base[1]));
	const bases = [thumb, ...fingers].map((d) => digitBase(d));
	for (const b of bases) palmBars.push(bar(wrist, b, palmMass / bases.length));
	for (const b of palmBars.slice(1)) join(palmBars[0], b);
	const digit = (d, base, behind, sign, hyper) => {
		let dir = dirOf(d.alpha);
		let zero = dir;
		let joint = base;
		let prevStart = behind;
		d.len.forEach((len, k) => {
			dir += sign * d.flex[k] * deg;
			const end = add([at(joint)[0] + mm(len) * Math.cos(dir), at(joint)[1] + mm(len) * Math.sin(dir)]);
			const bone = bar(joint, end, cylinder(len, d.width[k]));
			const off = (u) => {
				const [ux, uy] = unit(u);
				const [nx, ny] = unit(u + sign * Math.PI / 2);
				const [jx, jy] = at(joint);
				return [jx + .3 * mm(len) * ux + mm(d.width[k]) / 2 * nx, jy + .3 * mm(len) * uy + mm(d.width[k]) / 2 * ny];
			};
			const q = add(off(dir));
			join(bone, bar(joint, q, .001));
			const straight = off(zero - sign * hyper[k] * deg);
			const p0 = at(prevStart);
			springs.push({
				id: springs.length,
				a: prevStart,
				b: q,
				k: k === 0 && behind !== wrist ? 4e4 : 1e4,
				rest: Math.hypot(straight[0] - p0[0], straight[1] - p0[1]),
				tensionOnly: true
			});
			prevStart = joint;
			joint = end;
			zero = dir;
		});
	};
	digit(thumb, bases[0], wrist, 1, [
		0,
		0,
		10
	]);
	fingers.forEach((f, i) => {
		const [bx, by] = at(bases[i + 1]);
		const u = dirOf(f.alpha);
		const mc = add([bx - mm(35) * Math.cos(u), by - mm(35) * Math.sin(u)]);
		join(palmBars[0], bar(mc, bases[i + 1], .001));
		digit(f, bases[i + 1], mc, -1, [
			20,
			0,
			5
		]);
	});
	const radial = add([-mm(25), mm(10)], "fixed");
	const ulnar = add([mm(25), mm(10)], "fixed");
	const taut = (anchor, palmPoint, tilt) => {
		const p = rotateAbout([0, 0], at(palmPoint), tilt);
		const a = at(anchor);
		return Math.hypot(p[0] - a[0], p[1] - a[1]);
	};
	springs.push({
		id: springs.length,
		a: radial,
		b: bases[0],
		k: 5e4,
		rest: taut(radial, bases[0], 30 * deg),
		tensionOnly: true
	});
	springs.push({
		id: springs.length,
		a: ulnar,
		b: bases[4],
		k: 5e4,
		rest: taut(ulnar, bases[4], -20 * deg),
		tensionOnly: true
	});
	return {
		points,
		links,
		springs,
		gears: [],
		meshes: [],
		rackMeshes: [],
		joins
	};
}
/**
* The rimless wheel, the simplest passive walker (McGeer, "Passive dynamic walking", Int. J.
* Robotics Research 9 (1990) 62–82). Spokes around a heavy hub roll down a slope with no
* motor: each step the wheel falls forward onto the next spoke, and that impact (restitution 0,
* no slip) takes away the energy the step down the slope gave, so it settles into a steady
* gait. The spokes are joined into one rigid body.
*/
function rimlessWheel(spokes = 8, L = .3, slopeDeg = -12) {
	const alpha = Math.PI / spokes;
	const lean = 4 * Math.PI / 180;
	const hub = [L * Math.sin(lean), L * Math.cos(lean) + 1e-4];
	const points = [pt(0, hub[0], hub[1], "free", 4)];
	for (let k = 0; k < spokes; k++) {
		const a = -Math.PI / 2 - lean + 2 * alpha * k;
		points.push(pt(k + 1, hub[0] + L * Math.cos(a), hub[1] + L * Math.sin(a)));
	}
	const links = barsM(points.slice(1).map((p) => [
		0,
		p.id,
		.1
	]));
	return {
		points,
		links,
		springs: [],
		gears: [],
		meshes: [],
		rackMeshes: [],
		joins: links.slice(1).map((l, i) => ({
			id: i,
			a: {
				kind: "link",
				id: 0
			},
			b: {
				kind: "link",
				id: l.id
			}
		})),
		ground: straightGround(0, slopeDeg, -3, 45, 13, 0, 1)
	};
}
/**
* A little motor car on two wheels over hilly ground. The rear wheel carries the motor, whose
* housing is joined to the chassis: the chassis takes the motor's reaction, so it noses up as
* the car pulls away and up the slopes. The wheels grip the ground through friction.
*/
function motorCar() {
	const R = .15;
	const y = .15009999999999998;
	return {
		points: [
			pt(0, 0, y),
			pt(1, .7, y),
			pt(2, .3, .45, "free", .5)
		],
		links: barsM([
			[
				0,
				1,
				1
			],
			[
				0,
				2,
				.2
			],
			[
				1,
				2,
				.2
			]
		]),
		springs: [],
		gears: [{
			...gear(0, 0, R, .5),
			wheel: true,
			motor: {
				torque: -2.5,
				noLoadRpm: 150,
				mass: .3,
				mounted: false
			}
		}, {
			...gear(1, 1, R, .5),
			wheel: true
		}],
		meshes: [],
		rackMeshes: [],
		joins: [{
			id: 0,
			a: {
				kind: "motor",
				id: 0
			},
			b: {
				kind: "link",
				id: 0
			}
		}],
		ground: {
			points: [
				[-2, 0],
				[1.5, 0],
				[2.5, .25],
				[3.5, .3],
				[4.5, .05],
				[5.5, -.15],
				[6.5, .2],
				[7.5, .55],
				[8.5, .6],
				[9.5, .3],
				[10.5, 0],
				[12, .1],
				[14, 0]
			],
			restitution: 0,
			friction: .9
		}
	};
}
/**
* A twin-rotor drone seen from the side: a frame with a motor and propeller at each end, the
* motors joined to the frame (a propeller's motor is its hub). Each motor has a lever, set a
* little above hover, so it lifts off the ground and climbs; pull one lever back and the
* frame tilts and flies sideways.
*/
function twinRotor() {
	const y = 1e-4;
	const rotor = (id, center, color) => ({
		...gear(id, center, .15, .045),
		teeth: 2,
		propeller: {
			angle: 0,
			blades: 2
		},
		motor: {
			torque: .3,
			noLoadRpm: 8e3,
			mass: .1,
			mounted: false,
			lever: {
				color,
				scale: .3,
				position: .71
			}
		}
	});
	return {
		points: [
			pt(0, -.4, y),
			pt(1, .4, y),
			pt(2, 0, y, "free", .1)
		],
		links: barsM([[
			0,
			2,
			.15
		], [
			2,
			1,
			.15
		]]),
		springs: [],
		gears: [rotor(0, 0, "#e04f5f"), rotor(1, 1, "#2f9e8f")],
		meshes: [],
		rackMeshes: [],
		joins: [
			{
				id: 0,
				a: {
					kind: "gear",
					id: 0
				},
				b: {
					kind: "link",
					id: 0
				}
			},
			{
				id: 1,
				a: {
					kind: "link",
					id: 0
				},
				b: {
					kind: "link",
					id: 1
				}
			},
			{
				id: 2,
				a: {
					kind: "gear",
					id: 1
				},
				b: {
					kind: "link",
					id: 1
				}
			}
		],
		ground: straightGround(0, 0, -3, 3, 7, .2, .8)
	};
}
/**
* A robot-arm joint: a motor on a fixed axle turns a two-part arm (joined to its gear), and a PID
* controller measuring the upper arm's angle holds it at the target its lever sets, against
* gravity and the swinging forearm.
*/
function pidArm() {
	return {
		points: [
			pt(0, 0, 0, "fixed"),
			pt(1, .8, 0),
			pt(2, 1.4, 0, "free", .3)
		],
		links: barsM([[
			0,
			1,
			.6
		], [
			1,
			2,
			.2
		]]),
		springs: [],
		gears: [{
			...gear(0, 0, .12, .3),
			motor: {
				torque: 8,
				noLoadRpm: 60,
				mass: .5,
				mounted: true,
				pid: {
					kp: .4,
					ki: .3,
					kd: .06,
					offset: 0,
					sensor: {
						body: {
							kind: "link",
							id: 0
						},
						quantity: "angle"
					},
					color: "#7b5ce0",
					lever: {
						color: "#e04f5f",
						scale: 90,
						position: .5
					}
				}
			}
		}],
		meshes: [],
		rackMeshes: [],
		joins: [{
			id: 0,
			a: {
				kind: "gear",
				id: 0
			},
			b: {
				kind: "link",
				id: 0
			}
		}]
	};
}
/**
* A pendulum to swing up and balance, made for training a controller: a 0.6 m bar with a load at
* its tip hangs from a motor on the ground, joined to the motor's gear. The motor gives at most
* 1 N·m, under half what holding the bar out sideways takes (about 2.6 N·m), so it has to pump the
* swing up. A chip on the ground drives the motor and senses the bar, 50 times a second: its
* manifest is what a trained policy observes and commands.
*/
function swingUpPendulum() {
	return {
		points: [pt(0, 0, 0, "fixed"), pt(1, 0, -.6, "free", .2)],
		links: barsM([[
			0,
			1,
			.5
		]]),
		springs: [],
		gears: [{
			...gear(0, 0, .08, .1),
			motor: {
				torque: 1,
				noLoadRpm: 0,
				mass: .2,
				mounted: true
			}
		}],
		meshes: [],
		rackMeshes: [],
		joins: [{
			id: 0,
			a: {
				kind: "gear",
				id: 0
			},
			b: {
				kind: "link",
				id: 0
			}
		}],
		chips: [{
			id: 0,
			on: null,
			at: [.45, .25],
			rateHz: 50,
			program: null
		}],
		wires: [{
			id: 0,
			chip: 0,
			to: {
				kind: "motor",
				gear: 0
			},
			length: 5
		}, {
			id: 1,
			chip: 0,
			to: {
				kind: "sensor",
				body: {
					kind: "link",
					id: 0
				},
				at: [.3, 0]
			},
			length: 5
		}]
	};
}
/** A robot-arm joint's program: its PID controller's target swept as a sine, set by two parameters. */
var ARM_PROGRAM = `"""Sweeps the arm: sets its PID controller's target to a sine (rad), 50 times a second."""

import math

import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import PidState


class Sweep(Node):
    def __init__(self):
        super().__init__('sweep')
        self.amplitude = self.declare_parameter('amplitude', 0.6).value  # rad
        self.period = self.declare_parameter('period', 4.0).value  # s
        self.target = self.create_publisher(Float64, 'pid_g1/target', 10)
        self.create_subscription(PidState, 'pid_g1/state', self.on_state, 10)
        self.create_timer(0.02, self.tick)
        self.error = 0.0

    def on_state(self, msg: PidState):
        self.error = msg.error

    def tick(self):
        t = self.get_clock().now().nanoseconds * 1e-9
        self.target.publish(Float64(data=self.amplitude * math.sin(2 * math.pi * t / self.period)))
        if round(t * 50) % 50 == 0:
            self.get_logger().info(f't = {t:.0f} s: {math.degrees(self.error):+.1f}° from the target')


def main():
    rclpy.init()
    rclpy.spin(Sweep())


if __name__ == '__main__':
    main()
`;
/** The robot-arm joint, its PID controller's target set by a chip's Python program in place of a lever. */
function chipArm() {
	const d = pidArm();
	delete d.gears[0].motor.pid.lever;
	d.chips = [{
		id: 0,
		on: null,
		at: [-.35, -.3],
		rateHz: 50,
		program: {
			kind: "python",
			source: ARM_PROGRAM,
			fileName: "sweep.py"
		}
	}];
	d.wires = [{
		id: 0,
		chip: 0,
		to: {
			kind: "pid",
			gear: 0
		},
		length: 5
	}];
	return d;
}
/** The arm's sweep as blocks: every 20 ms, the PID target set to amplitude × sin(360° × time / period). */
var num = (n) => ({ shadow: {
	type: "math_number",
	fields: { NUM: n }
} });
var op = (OP, A, B) => ({ block: {
	type: "math_arithmetic",
	fields: { OP },
	inputs: {
		A,
		B
	}
} });
var param = (NAME, DEFAULT) => ({ block: {
	type: "chip_param",
	fields: {
		NAME,
		DEFAULT
	}
} });
var ARM_BLOCKS = { blocks: {
	languageVersion: 0,
	blocks: [{
		type: "chip_every",
		x: 20,
		y: 20,
		fields: { MS: 20 },
		inputs: { DO: { block: {
			type: "chip_pid_set",
			fields: { WIRE: "pid_g1" },
			inputs: { VALUE: op("MULTIPLY", param("amplitude", 34), { block: {
				type: "math_trig",
				fields: { OP: "SIN" },
				inputs: { NUM: op("MULTIPLY", num(360), op("DIVIDE", { block: { type: "chip_time" } }, param("period", 4))) }
			} }) }
		} } }
	}, {
		type: "chip_every",
		x: 20,
		y: 160,
		fields: { MS: 1e3 },
		inputs: { DO: { block: {
			type: "chip_say",
			inputs: { VALUE: { block: {
				type: "text_join",
				extraState: { itemCount: 2 },
				inputs: {
					ADD0: { shadow: {
						type: "text",
						fields: { TEXT: "error (°): " }
					} },
					ADD1: { block: {
						type: "math_round",
						fields: { OP: "ROUND" },
						inputs: { NUM: { block: {
							type: "chip_pid_get",
							fields: {
								WIRE: "pid_g1",
								FIELD: "error"
							}
						} } }
					} }
				}
			} } }
		} } }
	}]
} };
/** The robot-arm joint swept by a chip's block program (the same sweep as the Python one). */
function chipArmBlocks() {
	const d = chipArm();
	d.chips[0].program = {
		kind: "blocks",
		workspace: ARM_BLOCKS
	};
	return d;
}
/** The car's program: holds its wheel's speed, and says when its wire snaps. */
var CAR_PROGRAM = `"""Drives the car at a steady speed until its wire snaps (then the motor is cut off)."""

import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from sensor_msgs.msg import JointState
from linkage_msgs.msg import WireStatus

TARGET = -8.0  # rad/s: the wheel turning clockwise, about 1.2 m/s


class Driver(Node):
    def __init__(self):
        super().__init__('driver')
        self.torque = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_subscription(JointState, 'motor_g1/state', self.on_motor, 10)
        self.create_subscription(WireStatus, 'wire_status', self.on_wires, 10)

    def on_motor(self, msg: JointState):
        speed = msg.velocity[0]
        self.torque.publish(Float64(data=max(-2.5, min(2.5, 1.5 * (TARGET - speed)))))

    def on_wires(self, msg: WireStatus):
        if msg.snapped:
            self.get_logger().warn(f'wire {msg.snapped[0]} snapped: the car coasts from here')


def main():
    rclpy.init()
    rclpy.spin(Driver())


if __name__ == '__main__':
    main()
`;
/** The motor car driven by a chip on the ground, through a 4 m wire that snaps as the car drives off. */
function chipCar() {
	const d = motorCar();
	d.chips = [{
		id: 0,
		on: null,
		at: [-1.2, .3],
		rateHz: 50,
		program: {
			kind: "python",
			source: CAR_PROGRAM,
			fileName: "driver.py"
		}
	}];
	d.wires = [{
		id: 0,
		chip: 0,
		to: {
			kind: "motor",
			gear: 0
		},
		length: 4
	}];
	return d;
}
/**
* Tower Bridge, London (1894), at about 1:25: its two bascules open for a ship. Each leaf is a
* deck welded to a tail that carries a counterweight below the road, turning on a trunnion at the
* pier; a motor on the trunnion, its PID controller holding the leaf's angle at what its lever
* says, raises it (the real ones were raised by hydraulic engines, balanced the same way). The
* towers and the two high-level walkways stand still, and the side spans' suspension chains hang
* from the tower tops to the shore. Made to show the beam analysis: measure a leaf (pause, click
* it) and open its bending moment, or colour every bar by it, as the cantilever's moment at the
* trunnion turns into compression along it as it rises.
*/
function towerBridge() {
	const [pier, tip, tail] = [
		1.2,
		.004,
		.4
	];
	const [towerX, top, walk, base] = [
		1.38,
		2.05,
		1.85,
		-.45
	];
	const leafMass = 3;
	const counterweight = 4;
	const chain = (side, firstId) => {
		const [ax, ay, bx, by] = [
			side * towerX,
			top,
			side * 3.2,
			.35
		];
		const n = 5;
		return Array.from({ length: 4 }, (_, k) => {
			const u = (k + 1) / n;
			return pt(firstId + k, ax + u * (bx - ax), ay + u * (by - ay) - .18 * Math.sin(Math.PI * u));
		});
	};
	const points = [
		pt(0, -pier, 0, "fixed"),
		pt(1, -tip, 0),
		weighted(pt(2, -pier - tail, 0), counterweight),
		pt(3, pier, 0, "fixed"),
		pt(4, tip, 0),
		weighted(pt(5, pier + tail, 0), counterweight),
		pt(6, -towerX, base, "fixed"),
		pt(7, -towerX, top, "fixed"),
		pt(8, towerX, base, "fixed"),
		pt(9, towerX, top, "fixed"),
		pt(10, -towerX, walk, "fixed"),
		pt(11, towerX, walk, "fixed"),
		pt(12, -3.2, .35, "fixed"),
		pt(13, 3.2, .35, "fixed"),
		...chain(-1, 14),
		...chain(1, 18)
	];
	const links = barsM([
		[
			0,
			1,
			leafMass
		],
		[
			0,
			2,
			.5
		],
		[
			3,
			4,
			leafMass
		],
		[
			3,
			5,
			.5
		],
		[
			6,
			7,
			4
		],
		[
			8,
			9,
			4
		],
		[
			7,
			9,
			1.5
		],
		[
			10,
			11,
			1.5
		],
		[
			7,
			14,
			.3
		],
		[
			14,
			15,
			.3
		],
		[
			15,
			16,
			.3
		],
		[
			16,
			17,
			.3
		],
		[
			17,
			12,
			.3
		],
		[
			9,
			18,
			.3
		],
		[
			18,
			19,
			.3
		],
		[
			19,
			20,
			.3
		],
		[
			20,
			21,
			.3
		],
		[
			21,
			13,
			.3
		]
	]);
	const bascule = (id, centre, leaf, offset, scale, color, lever) => ({
		...gear(id, centre, .1, .3),
		motor: {
			torque: 6,
			noLoadRpm: 2.5,
			mass: .5,
			mounted: true,
			pid: {
				kp: .3,
				ki: .1,
				kd: .15,
				offset,
				sensor: {
					body: {
						kind: "link",
						id: leaf
					},
					quantity: "angle"
				},
				color,
				lever: {
					color: lever,
					scale,
					position: 1
				}
			}
		}
	});
	return {
		points,
		links,
		springs: [],
		gears: [bascule(0, 0, 0, 0, 80, "#7b5ce0", "#e04f5f"), bascule(1, 3, 2, 180, -80, "#2f9e8f", "#f2a93b")],
		meshes: [],
		rackMeshes: [],
		joins: [
			{
				id: 0,
				a: {
					kind: "link",
					id: 0
				},
				b: {
					kind: "link",
					id: 1
				}
			},
			{
				id: 1,
				a: {
					kind: "gear",
					id: 0
				},
				b: {
					kind: "link",
					id: 0
				}
			},
			{
				id: 2,
				a: {
					kind: "link",
					id: 2
				},
				b: {
					kind: "link",
					id: 3
				}
			},
			{
				id: 3,
				a: {
					kind: "gear",
					id: 1
				},
				b: {
					kind: "link",
					id: 2
				}
			}
		]
	};
}
/** The motor car with cruise control: a PID controller on its motor holds the chassis's speed over the hills. */
function cruiseCar() {
	const d = motorCar();
	d.gears[0].motor = {
		torque: 3,
		noLoadRpm: 150,
		mass: .3,
		mounted: false,
		pid: {
			kp: 3,
			ki: 6,
			kd: 0,
			offset: 0,
			sensor: {
				body: {
					kind: "link",
					id: 0
				},
				quantity: "vx"
			},
			color: "#2f9e8f",
			lever: {
				color: "#f2a93b",
				scale: 1.5,
				position: .6
			}
		}
	};
	return d;
}
/** A rigid square frame (braced by a diagonal) dropped corner-first onto the floor. */
function tumblingBox() {
	const s = .4;
	const c = [0, .8];
	const tilt = 25 * Math.PI / 180;
	return {
		points: [
			[-.4 / 2, -.4 / 2],
			[s / 2, -.4 / 2],
			[s / 2, s / 2],
			[-.4 / 2, s / 2]
		].map(([x, y], i) => pt(i, c[0] + x * Math.cos(tilt) - y * Math.sin(tilt), c[1] + x * Math.sin(tilt) + y * Math.cos(tilt))),
		links: barsM([
			[
				0,
				1,
				.5
			],
			[
				1,
				2,
				.5
			],
			[
				2,
				3,
				.5
			],
			[
				3,
				0,
				.5
			],
			[
				0,
				2,
				.2
			]
		]),
		springs: [],
		gears: [],
		meshes: [],
		rackMeshes: [],
		ground: straightGround(0, 0, -2, 2, 9, .4, .6)
	};
}
/** A loose chain of 12 links dropped onto the floor, many joints touching at once. */
function droppedChain(n = 12, len = .1) {
	const points = [pt(0, -.55, .9)];
	for (let k = 1; k <= n; k++) {
		const a = -.35 + .5 * Math.sin(k / n * Math.PI * 1.5);
		const p = points[k - 1];
		points.push(pt(k, p.x + len * Math.cos(a), p.y + len * Math.sin(a)));
	}
	return {
		points,
		links: bars(points.slice(1).map((p) => [p.id - 1, p.id]), .05),
		springs: [],
		gears: [],
		meshes: [],
		rackMeshes: [],
		ground: straightGround(0, 0, -2, 2, 9, .1, .7)
	};
}
/**
* A rack railway (Riggenbach, Marsh, Abt…): on a slope too steep for wheel friction, the
* car's cog wheels engage a toothed rack laid between the rails. Here two cog wheels joined
* by the chassis roll on a 20° rack; the haulage cable is a spring to the top station.
*/
function cogRailway() {
	const al = 20 * Math.PI / 180;
	const R = .15;
	const A = [-1.2, -.7];
	const e = [Math.cos(al), Math.sin(al)];
	const n = [-e[1], e[0]];
	const along = (xi, h = 0) => [A[0] + e[0] * xi + n[0] * h, A[1] + e[1] * xi + n[1] * h];
	return {
		points: [
			pt(0, ...A, "fixed"),
			pt(1, ...along(2.6), "fixed"),
			pt(2, ...along(1.3, R)),
			pt(3, ...along(.8, R)),
			pt(4, ...along(2.6, R), "fixed")
		],
		links: [{
			id: 0,
			a: 0,
			b: 1,
			mass: 1,
			rack: 1
		}, {
			id: 1,
			a: 3,
			b: 2,
			mass: 2
		}],
		springs: [spring(0, 2, 4, 40, .75)],
		gears: [gear(0, 2, R, .5), gear(1, 3, R, .5)],
		meshes: [],
		rackMeshes: [{
			id: 0,
			gear: 0,
			rack: 0
		}, {
			id: 1,
			gear: 1,
			rack: 0
		}]
	};
}
/**
* A closed chain of n equal bars whose joints start on a circle of radius r (a regular n-gon),
* pinned to the ground at its top joint. Each link is L = 2 r sin(π/n) long.
*/
function ring(n, r) {
	const centre = [0, .2];
	return {
		points: Array.from({ length: n }, (_, k) => {
			const a = Math.PI / 2 + 2 * Math.PI * k / n;
			return pt(k, centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a), k === 0 ? "fixed" : "free");
		}),
		links: bars(Array.from({ length: n }, (_, k) => [k, (k + 1) % n]), .1),
		springs: [],
		gears: [],
		meshes: [],
		rackMeshes: []
	};
}
/**
* Peaucellier–Lipkin linkage (1864), the first planar linkage to draw an exact straight line.
* The rhombus A–C–B–P (side s) and the arms O–A, O–B (length l) make P the inverse of C in a
* circle about O: OC · OP = l² − s². C is held on a circle through O by the crank O₂–C, so P
* moves on the straight line x = O_x + (l² − s²)/(2r).
*/
function peaucellier() {
	const O = [-.6, 0];
	const r = .3;
	const O2 = [O[0] + r, 0];
	const [l, s] = [.8, .5];
	const crank = Math.PI / 3;
	const C = [O2[0] + r * Math.cos(crank), r * Math.sin(crank)];
	const OC = Math.hypot(C[0] - O[0], C[1] - O[1]);
	const u = [(C[0] - O[0]) / OC, (C[1] - O[1]) / OC];
	const OP = (l * l - s * s) / OC;
	const Pp = [O[0] + OP * u[0], O[1] + OP * u[1]];
	const A = circleIntersect(O, l, C, s, upper);
	const B = circleIntersect(O, l, C, s, lower);
	const lineX = Pp[0];
	return {
		points: [
			pt(0, O[0], O[1], "fixed"),
			pt(1, O2[0], O2[1], "fixed"),
			pt(2, C[0], C[1]),
			pt(3, A[0], A[1]),
			pt(4, B[0], B[1]),
			pt(5, Pp[0], Pp[1], "free", .3),
			pt(6, lineX, 0, "fixed")
		],
		links: barsM([
			[
				1,
				2,
				.1
			],
			[
				0,
				3,
				.2
			],
			[
				0,
				4,
				.2
			],
			[
				3,
				2,
				.15
			],
			[
				2,
				4,
				.15
			],
			[
				3,
				5,
				.15
			],
			[
				4,
				5,
				.15
			]
		]),
		springs: [spring(0, 5, 6, 40, 0)],
		gears: [],
		meshes: [],
		rackMeshes: []
	};
}
var presets = [
	{
		name: "Strandbeest leg (Jansen linkage)",
		group: "Famous mechanisms",
		build: () => jansenLeg()
	},
	{
		name: "Strandbeest leg driven by a crank motor",
		group: "Famous mechanisms",
		build: () => drivenJansenLeg()
	},
	{
		name: "Strandbeest with four legs, gear-coupled and motor-driven",
		group: "Famous mechanisms",
		build: () => strandbeest()
	},
	{
		name: "Quick-return mechanism (crank and slotted lever)",
		group: "Famous mechanisms",
		build: () => quickReturn()
	},
	{
		name: "Tower Bridge: bascules opening (beam forces, deflection)",
		group: "Famous mechanisms",
		build: () => towerBridge(),
		drag: .3,
		view: {
			x: [-3.5, 3.5],
			y: [-.8, 2.4]
		},
		analysis: {
			colour: "M",
			mode: "dist",
			scale: "run",
			deflect: 100
		}
	},
	{
		name: "Watt's sun-and-planet gear",
		group: "Famous mechanisms",
		build: () => ({
			points: [
				pt(0, -.5, .6, "fixed"),
				pt(1, .75, .6),
				pt(2, .6, -.8, "fixed"),
				pt(3, .6, -.52),
				pin(4, .689, -.532, 1)
			],
			links: barsM([
				[
					0,
					1,
					1.5
				],
				[
					1,
					3,
					.3
				],
				[
					1,
					4,
					.1
				],
				[
					2,
					3,
					.2
				]
			]),
			springs: [],
			gears: [gear(0, 2, .14, 4), gear(1, 3, .14, .4)],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}],
			rackMeshes: []
		})
	},
	{
		name: "Oil-well pump jack",
		group: "Famous mechanisms",
		build: () => ({
			points: [
				pt(0, .5, 0, "fixed"),
				pt(1, .85, 0, "fixed"),
				weighted(pin(2, .641, .141, 0), 2),
				pt(3, -.3, .75, "fixed"),
				pt(4, .55, .85),
				pt(5, -1.2, .85, "free", .5),
				pt(6, -1.2, -.6, "fixed")
			],
			links: barsM([
				[
					2,
					4,
					.4
				],
				[
					3,
					4,
					.5
				],
				[
					3,
					5,
					.6
				],
				[
					4,
					5,
					.6
				]
			]),
			springs: [spring(0, 5, 6, 40, 1.2)],
			gears: [gear(0, 0, .25, 1.5), gear(1, 1, .1, .3)],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}],
			rackMeshes: []
		})
	},
	{
		name: "Four-stroke engine with 2:1 timing gears",
		group: "Famous mechanisms",
		build: () => ({
			points: [
				pt(0, 0, 0, "fixed"),
				pin(1, .06, .104, 0),
				pt(2, 0, .55, "lockX", .5),
				pt(3, 0, .95, "fixed"),
				pt(4, .45, 0, "fixed")
			],
			links: barsM([[
				1,
				2,
				.3
			]]),
			springs: [spring(0, 2, 3, 60, .65)],
			gears: [gear(0, 0, .15, 2), gear(1, 4, .3, .6)],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}],
			rackMeshes: []
		})
	},
	{
		name: "Peaucellier–Lipkin straight-line linkage",
		group: "Famous mechanisms",
		build: () => peaucellier()
	},
	{
		name: "Rack-and-pinion steering (top view)",
		group: "Famous mechanisms",
		build: () => steering(),
		topView: true
	},
	{
		name: "Trapezoid (Ackermann) steering linkage (top view)",
		group: "Famous mechanisms",
		build: () => trapezoidSteering(),
		topView: true
	},
	{
		name: "Cog railway car on a rack incline",
		group: "Famous mechanisms",
		build: () => cogRailway()
	},
	{
		name: "Human leg swing with a four-bar knee (O'Connor 1989)",
		group: "Famous mechanisms",
		build: () => humanLeg()
	},
	{
		name: "Human hand, flattened (Cerruti et al. 2015 proportions)",
		group: "Famous mechanisms",
		build: () => humanHand(),
		drag: 2
	},
	{
		name: "Rimless wheel walking down a slope (McGeer 1990)",
		group: "Famous mechanisms",
		build: () => rimlessWheel(),
		follow: true
	},
	{
		name: "Watt's linkage axle on coil springs",
		group: "Famous mechanisms",
		build: () => ({
			points: [
				pt(0, -.8, .1, "fixed"),
				pt(1, -.1, .1),
				pt(2, .1, -.3),
				pt(3, .8, -.3, "fixed"),
				pt(4, -.1, .8, "fixed"),
				pt(5, .1, .4, "fixed")
			],
			links: barsM([
				[
					0,
					1,
					.3
				],
				[
					1,
					2,
					3
				],
				[
					2,
					3,
					.3
				]
			]),
			springs: [spring(0, 1, 4, 120, .62), spring(1, 2, 5, 120, .62)],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Watch balance wheel and hairspring",
		group: "Famous mechanisms",
		build: () => ({
			points: [
				pt(0, 0, .2, "fixed"),
				pin(1, .11, .39, 0),
				pt(2, -.5, .42, "fixed"),
				pt(3, .5, .42, "fixed")
			],
			links: [],
			springs: [spring(0, 1, 2, 40, .3), spring(1, 1, 3, 40, .3)],
			gears: [gear(0, 0, .3, 1)],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Simple pendulum",
		group: "Basics",
		build: () => ({
			points: [pt(0, 0, .8, "fixed"), pt(1, .8, .4, "free", 1)],
			links: bars([[0, 1]], .2),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Double pendulum",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, 0, .8, "fixed"),
				pt(1, .7, 1),
				pt(2, 1.3, .6)
			],
			links: bars([[0, 1], [1, 2]]),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Triple pendulum",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.4, .9, "fixed"),
				pt(1, .2, .9),
				pt(2, .7, .9),
				pt(3, 1.1, .9)
			],
			links: bars([
				[0, 1],
				[1, 2],
				[2, 3]
			]),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Cart-pole (y-locked cart)",
		group: "Basics",
		build: () => ({
			points: [pt(0, 0, .2, "lockY", 2), pt(1, .5, -.6, "free", .5)],
			links: bars([[0, 1]], .3),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Slider-crank",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.9, 0, "fixed"),
				pt(1, -.6, .4),
				pt(2, .6, 0, "lockY", 1)
			],
			links: bars([[0, 1], [1, 2]]),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Four-bar linkage",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.8, -.3, "fixed"),
				pt(1, -.6, .4),
				pt(2, .5, .6),
				pt(3, .6, -.3, "fixed")
			],
			links: bars([
				[0, 1],
				[1, 2],
				[2, 3]
			]),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Box dropped onto the floor",
		group: "Basics",
		build: () => tumblingBox()
	},
	{
		name: "Chain dropped onto the floor",
		group: "Basics",
		build: () => droppedChain()
	},
	{
		name: "Bead on a swinging rod, with end stops",
		group: "Basics",
		view: {
			x: [-1.1, 1.1],
			y: [-.5, 1.2]
		},
		build: () => ({
			points: [
				pt(0, 0, .6, "fixed"),
				pt(1, .9, .6),
				{
					...pt(2, .4, .6, "free", .3),
					slide: {
						on: {
							kind: "link",
							id: 0
						},
						angle: 0,
						range: {
							min: -.25,
							max: .4,
							restitution: .3
						}
					}
				}
			],
			links: bars([[0, 1]], 1),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Hanging chain (closed loop)",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -1, .8, "fixed"),
				pt(1, -.7, .3),
				pt(2, 0, .1),
				pt(3, .6, .2),
				pt(4, 1, .8, "fixed")
			],
			links: bars([
				[0, 1],
				[1, 2],
				[2, 3],
				[3, 4]
			], .5),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Ring chain of 30 links",
		group: "Basics",
		build: () => ring(30, .6)
	},
	{
		name: "Mass on a spring (horizontal rail)",
		group: "Basics",
		build: () => ({
			points: [pt(0, -.9, 0, "fixed"), pt(1, .4, 0, "lockY", 1)],
			links: [],
			springs: [spring(0, 0, 1, 40, .8)],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Elastic pendulum",
		group: "Basics",
		build: () => ({
			points: [pt(0, 0, .9, "fixed"), pt(1, .5, .1, "free", 1)],
			links: [],
			springs: [spring(0, 0, 1, 60, .6)],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Pendulum held by a spring",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, 0, .8, "fixed"),
				pt(1, .6, 0, "free", .5),
				pt(2, 1.3, .3, "fixed")
			],
			links: bars([[0, 1]]),
			springs: [spring(0, 1, 2, 30, .4)],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Spring-loaded four-bar",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.8, -.3, "fixed"),
				pt(1, -.6, .4),
				pt(2, .5, .6),
				pt(3, .6, -.3, "fixed"),
				pt(4, -.2, 1.2, "fixed")
			],
			links: bars([
				[0, 1],
				[1, 2],
				[2, 3]
			]),
			springs: [spring(0, 1, 4, 80, .5), spring(1, 2, 4, 80, .5)],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	},
	{
		name: "Geared five-bar linkage",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.36, 0, "fixed"),
				pt(1, .36, 0, "fixed"),
				pin(2, -.36, .26, 0),
				pin(3, .36, .26, 1),
				pt(4, .1, .9)
			],
			links: bars([[2, 4], [3, 4]], .4),
			springs: [],
			gears: [gear(0, 0, .36, 1), gear(1, 1, .36, 1)],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}],
			rackMeshes: []
		})
	},
	{
		name: "Planetary gear with pendulum",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, 0, .3, "fixed"),
				pt(1, .45, .3),
				pin(2, .55, .3, 1),
				pt(3, .55, -.2, "free", .3)
			],
			links: bars([[0, 1], [2, 3]], .3),
			springs: [],
			gears: [gear(0, 0, .3, 1, true), gear(1, 1, .15, .5)],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}],
			rackMeshes: []
		})
	},
	{
		name: "Gear train with crank weight",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, -.6, .2, "fixed"),
				pt(1, -.21, .2, "fixed"),
				pt(2, .39, .2, "fixed"),
				pin(3, .6, .45, 2),
				pt(4, .85, .8, "free", .4)
			],
			links: bars([[3, 4]], .2),
			springs: [],
			gears: [
				gear(0, 0, .15, .3),
				gear(1, 1, .24, .6),
				gear(2, 2, .36, .9)
			],
			meshes: [{
				id: 0,
				a: 0,
				b: 1
			}, {
				id: 1,
				a: 1,
				b: 2
			}],
			rackMeshes: []
		})
	},
	{
		name: "Rack and pinion on a spring",
		group: "Basics",
		build: () => ({
			points: [
				pt(0, 0, .2, "fixed"),
				pt(1, .25, -.4, "lockX"),
				pt(2, .25, .8, "lockX"),
				pt(3, .25, -.9, "fixed")
			],
			links: [{
				id: 0,
				a: 1,
				b: 2,
				mass: 1,
				rack: 1
			}],
			springs: [spring(0, 1, 3, 60, .5)],
			gears: [gear(0, 0, .25, 1.5)],
			meshes: [],
			rackMeshes: [{
				id: 0,
				gear: 0,
				rack: 0
			}]
		})
	},
	{
		name: "Motor car on wheels over hills",
		group: "Basics",
		build: () => motorCar(),
		follow: true
	},
	{
		name: "Twin-rotor drone with a lever per motor",
		group: "Basics",
		build: () => twinRotor(),
		follow: true
	},
	{
		name: "Robot-arm joint held by a PID controller",
		group: "Basics",
		build: () => pidArm()
	},
	{
		name: "Pendulum to swing up, with a chip for training",
		group: "Basics",
		build: () => swingUpPendulum()
	},
	{
		name: "Motor car with cruise control (PID on its speed)",
		group: "Basics",
		build: () => cruiseCar(),
		follow: true
	},
	{
		name: "Robot-arm joint swept by a chip’s Python program",
		group: "Basics",
		build: () => chipArm()
	},
	{
		name: "Robot-arm joint swept by a chip’s block program",
		group: "Basics",
		build: () => chipArmBlocks()
	},
	{
		name: "Motor car driven by a chip until its wire snaps",
		group: "Basics",
		build: () => chipCar(),
		follow: true
	},
	{
		name: "Pendulum on a vertical rail",
		group: "Basics",
		build: () => ({
			points: [pt(0, 0, .6, "lockX", 1), pt(1, .6, .3)],
			links: bars([[0, 1]]),
			springs: [],
			gears: [],
			meshes: [],
			rackMeshes: []
		})
	}
];
/** What each example is (the gallery's description), by name. */
var DESCRIPTIONS = {
	"Pendulum to swing up, with a chip for training": "A pendulum hanging from a motor too weak to lift it straight up (1 N·m against the 2.6 N·m holding it out takes): it has to be swung up. A chip on the ground drives the motor and senses the bar 50 times a second. Made for training a controller (docs/training-plan.md): export it with Export package and train with linkage-lab train.",
	"Strandbeest leg (Jansen linkage)": "Theo Jansen's eleven-bar leg: one crank turning drives the foot along a flat-bottomed path, the walking motion of his wind-driven beach creatures. Unpowered here: give the crank a pull and watch the foot's path.",
	"Strandbeest leg driven by a crank motor": "The Jansen leg with a motor on its crank, so it walks on its own. Select the foot joint to trace its path: long and flat at the bottom, where it would push on the ground.",
	"Strandbeest with four legs, gear-coupled and motor-driven": "Four Jansen legs on cranks coupled by gears and driven by one motor, phased so some feet are always on the ground, as in Jansen's beach walkers.",
	"Quick-return mechanism (crank and slotted lever)": "A crank pin slides in a slotted lever, so the lever's forward stroke is slow and its return quick: the motion of a shaping machine's ram. It uses a rail on a moving body.",
	"Tower Bridge: bascules opening (beam forces, deflection)": "London's 1894 bascule bridge at about 1:25. Counterweighted leaves are raised by motors under PID control while the towers and walkways stand. Made to show the beam analysis: bending colours and deflection are switched on, and a leaf's cantilever moment turns into compression as it rises.",
	"Watt's sun-and-planet gear": "James Watt's 1781 way round the crank patent: a planet gear fixed to the connecting rod orbits a sun gear on the flywheel shaft, turning it twice per stroke.",
	"Oil-well pump jack": "A nodding donkey: a motor and reduction gear turn a counterweighted crank, the pitman arm rocks the walking beam on its Samson post, and the horsehead lifts the sucker-rod string, modelled as a spring with the rods' weight.",
	"Four-stroke engine with 2:1 timing gears": "A slider-crank piston with its crankshaft driving a camshaft gear at half speed through 2:1 timing gears, as in a four-stroke engine.",
	"Peaucellier–Lipkin straight-line linkage": "The first linkage to turn rotation into an exact straight line (1864). As the input bar swings, the far joint traces a perfectly straight path.",
	"Rack-and-pinion steering (top view)": "A car's steering seen from above: the pinion on the steering column moves the rack sideways, and tie rods turn the wheels. Gravity is off, as it lies flat.",
	"Trapezoid (Ackermann) steering linkage (top view)": "The trapezoid linkage that steers a car's inner wheel more than its outer one, so both roll round the same centre. Seen from above, gravity off.",
	"Cog railway car on a rack incline": "A rack railway: a motor-driven pinion climbs a toothed rack up a steep slope, as on mountain railways where wheels alone would slip.",
	"Human leg swing with a four-bar knee (O'Connor 1989)": "A swinging leg whose knee is the crossed four-bar of the cruciate ligaments (O'Connor's model), so the knee's centre of rotation moves as it bends. Light tissue damping.",
	"Human hand, flattened (Cerruti et al. 2015 proportions)": "A hand laid flat with finger bones in measured proportions, tendons as springs. Pull a fingertip and the rest follow; good for joint forces.",
	"Rimless wheel walking down a slope (McGeer 1990)": "A wheel of spokes without a rim rolls down a slope in steps, each spoke landing in an impact: the simplest model of passive walking.",
	"Watt's linkage axle on coil springs": "An axle located sideways by a Watt's linkage, whose middle point moves in a nearly straight line, on coil springs: a classic rear suspension.",
	"Watch balance wheel and hairspring": "A watch's timekeeper: a balance wheel oscillating on its hairspring at a steady rate.",
	"Simple pendulum": "One bar on a pivot. Measure it and graph its angle, or its energy, which stays constant.",
	"Double pendulum": "Two bars, one hanging from the other: simple to draw, chaotic in motion. A good one for the beam diagrams and for breaking bars.",
	"Triple pendulum": "Three bars in a chain: even more chaotic than the double pendulum.",
	"Cart-pole (y-locked cart)": "A pendulum on a cart that slides along a horizontal rail: the classic balancing problem of control theory.",
	"Slider-crank": "A crank, a connecting rod and a piston on a rail: the mechanism of every piston engine and pump.",
	"Four-bar linkage": "The basic four-bar: a crank, a coupler and a rocker between two fixed pivots. Trace a coupler point for its curve.",
	"Box dropped onto the floor": "A rigid square frame, braced by a diagonal, falls corner first onto the ground and bounces and tumbles.",
	"Chain dropped onto the floor": "A chain of links falls onto the ground and piles up, with friction and impacts.",
	"Bead on a swinging rod, with end stops": "A bead slides along a swinging rod and hits stops at its ends: a rail on a moving body, with impacts.",
	"Hanging chain (closed loop)": "A closed loop of links hung from two points, settling into its catenary-like shape.",
	"Ring chain of 30 links": "Thirty links in a ring: a big mechanism with many coordinates and loop constraints, for watching the solver work.",
	"Mass on a spring (horizontal rail)": "A mass on a horizontal rail held by a spring: a simple harmonic oscillator.",
	"Elastic pendulum": "A pendulum whose rod is a spring, so swinging and bouncing trade energy.",
	"Pendulum held by a spring": "A pendulum with a spring pulling it sideways, shifting where it rests.",
	"Spring-loaded four-bar": "A four-bar linkage with a spring across it, oscillating about its balance point.",
	"Geared five-bar linkage": "Two cranks linked by gears drive a five-bar linkage, which then moves with a single freedom.",
	"Planetary gear with pendulum": "A planetary gear train with a pendulum: sun, planets and ring gear turning together.",
	"Gear train with crank weight": "A gear train whose last gear carries a weight on a crank, swinging the whole train back and forth.",
	"Rack and pinion on a spring": "A pinion meshed with a rack held by a spring, turning rotation into sliding.",
	"Motor car on wheels over hills": "A small car with a motor on its rear wheel drives over hilly ground, its wheels rolling with friction. The view follows it.",
	"Twin-rotor drone with a lever per motor": "A drone with two propellers, each motor worked by its own lever in the dock: fly it by hand. The view follows it.",
	"Robot-arm joint held by a PID controller": "A motor on a fixed axle holds an arm at the angle its lever sets, through a PID controller, against gravity and a swinging forearm.",
	"Motor car with cruise control (PID on its speed)": "The motor car with a PID controller holding its speed over the hills.",
	"Robot-arm joint swept by a chip’s Python program": "The robot-arm joint with a chip in place of its lever: the chip's Python program (a ROS 2 node) sets the PID controller's target to a sine, and logs how far the arm lags. Its amplitude and period are parameters, set in the chip's inspector.",
	"Robot-arm joint swept by a chip’s block program": "The same sweep built from blocks, Scratch-style: every 20 ms the PID controller's target is set to amplitude × sin(360° × time ÷ period), and once a second the chip says how far the arm lags. Blocks work in degrees; Edit blocks… opens them.",
	"Motor car driven by a chip until its wire snaps": "The motor car driven by a chip on the ground: its Python program holds the wheel's speed through the motor's state. The wire is 4 m long, so it snaps as the car drives away; the program is told, and the motor, cut off, stops pulling.",
	"Pendulum on a vertical rail": "A pendulum hanging from a block that slides on a vertical rail."
};
for (const p of presets) p.description ??= DESCRIPTIONS[p.name];
// src/app/DesignDocument.ts
/**
* The design being edited, as a document: kept in the browser (and brought up to date when read,
* as files are), its undo history, whether it has changes not saved to a file, and the title
* files are named by.
*
* @module
*/
/**
* A design read from storage or a file, made whole: what older versions saved is brought up to
* date, and references to parts that are not there are dropped. Null if it is not a design.
*/
function normaliseDesign(raw) {
	try {
		const d = raw;
		if (!d || !Array.isArray(d.points) || !Array.isArray(d.links)) return null;
		for (const step of NORMALISE) step(d);
		return d;
	} catch {
		return null;
	}
}
/** A ground saved as a straight line (height and slope): waypoints across the machine; one that is neither: none. */
function oldGround(d) {
	const old = d.ground;
	if (!old || Array.isArray(old.points)) return;
	if (typeof old.y !== "number" || typeof old.slope !== "number") {
		delete d.ground;
		return;
	}
	const xs = d.points.map((p) => p.x);
	const [lo, hi] = xs.length ? [Math.min(...xs) - 2, Math.max(...xs) + 2] : [-2, 2];
	d.ground = straightGround(old.y, old.slope, lo, hi, 9, old.restitution ?? .3, old.friction ?? .8);
}
var pair = (a) => Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === "number");
/** Chips well formed (a place, on a body or the ground), with a rate and a program (none) if they had none. */
function chipsOf(d) {
	d.chips = (Array.isArray(d.chips) ? d.chips : []).filter((c) => typeof c?.id === "number" && pair(c.at) && (c.on === null || typeof c.on?.id === "number"));
	for (const c of d.chips) {
		if (!(c.rateHz > 0)) c.rateHz = 100;
		if (c.program === void 0) c.program = null;
	}
}
/** Wires well formed (a sensor's end with a body and a place), with a length if they had none. */
function wiresOf(d) {
	const formed = (w) => typeof w?.id === "number" && typeof w.chip === "number" && !!w.to && (w.to.kind !== "sensor" || typeof w.to.body?.id === "number" && pair(w.to.at));
	d.wires = (Array.isArray(d.wires) ? d.wires : []).filter(formed);
	for (const w of d.wires) if (!(w.length > 0)) w.length = 5;
}
/**
* The steps bringing a saved design up to date, in order: lists missing from older versions,
* gears in the earlier gear-pair format dropped, the old straight ground, the old Fix angle
* tool's angles as joins; and references to parts that are not there dropped (meshes, joins,
* pins, rails, rack meshes, chips and wires, one driver per motor).
*/
var NORMALISE = [
	(d) => d.springs = Array.isArray(d.springs) ? d.springs : [],
	(d) => d.gears = Array.isArray(d.gears) && d.gears.every((g) => typeof g.center === "number") ? d.gears : [],
	(d) => d.meshes = (Array.isArray(d.meshes) ? d.meshes : []).filter((m) => d.gears.some((g) => g.id === m.a) && d.gears.some((g) => g.id === m.b)),
	oldGround,
	(d) => {
		if (d.ground && (d.ground.points.length < 2 || d.ground.points.some((p) => !Array.isArray(p) || p.length !== 2))) delete d.ground;
	},
	(d) => d.joins = Array.isArray(d.joins) ? d.joins : [],
	anglesToJoins,
	(d) => d.joins = d.joins.filter((j) => bodyExists(d, j.a) && bodyExists(d, j.b)),
	(d) => {
		for (const p of d.points) {
			if (p.pin && !bodyExists(d, p.pin)) delete p.pin;
			if (p.slide && (typeof p.slide.angle !== "number" || p.slide.on && !bodyExists(d, p.slide.on))) delete p.slide;
		}
	},
	(d) => d.rackMeshes = (Array.isArray(d.rackMeshes) ? d.rackMeshes : []).filter((m) => d.gears.some((g) => g.id === m.gear) && d.links.some((l) => l.id === m.rack && l.rack)),
	chipsOf,
	wiresOf,
	pruneChips,
	(d) => {
		for (const w of d.wires) if (w.to.kind === "motor") delete d.gears.find((g) => g.id === w.to.gear)?.motor?.lever;
	}
];
function bodyExists(d, ref) {
	if (ref.kind === "motor") return d.gears.some((g) => g.id === ref.id && !!g.motor);
	return ref.kind === "gear" ? d.gears.some((g) => g.id === ref.id) : d.links.some((l) => l.id === ref.id);
}
// src/cas/poly.ts
var symbols = /* @__PURE__ */ new Map();
/** Register (or re-register) a symbol with its LaTeX rendering. */
function defineSymbol(name, latex, kind) {
	symbols.set(name, {
		name,
		latex,
		kind
	});
	return name;
}
var atoms = /* @__PURE__ */ new Map();
function linKey(u) {
	return u.map(([n, c]) => `${n}*${c}`).join("+");
}
function internAtom(a) {
	const key = a.kind === "sym" ? `s:${a.name}` : `${a.kind}:${linKey(a.arg)}`;
	if (!atoms.has(key)) atoms.set(key, a);
	return key;
}
function atomOf(key) {
	const a = atoms.get(key);
	if (!a) throw new Error(`unknown atom ${key}`);
	return a;
}
var EPS = 1e-12;
function monoKey(m) {
	return m.map(([k, p]) => p === 1 ? k : `${k}^${p}`).join("·");
}
function mulMono(a, b) {
	const out = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) if (j >= b.length || i < a.length && a[i][0] < b[j][0]) out.push([a[i][0], a[i++][1]]);
	else if (i >= a.length || b[j][0] < a[i][0]) out.push([b[j][0], b[j++][1]]);
	else {
		out.push([a[i][0], a[i][1] + b[j][1]]);
		i++;
		j++;
	}
	return out;
}
/** Multiply a monomial by atom^k (k may be negative); null if a power would go negative. */
function shiftMono(m, atomKey, k) {
	const at = m.findIndex(([key]) => key >= atomKey);
	const i = at < 0 ? m.length : at;
	if (m[i]?.[0] === atomKey) {
		const np = m[i][1] + k;
		if (np < 0) return null;
		return [
			...m.slice(0, i),
			...np > 0 ? [[atomKey, np]] : [],
			...m.slice(i + 1)
		];
	}
	if (k < 0) return null;
	return k > 0 ? [
		...m.slice(0, i),
		[atomKey, k],
		...m.slice(i)
	] : [...m];
}
var Poly = class Poly {
	terms;
	constructor(terms) {
		this.terms = terms;
	}
	static zero = new Poly(/* @__PURE__ */ new Map());
	static fromTerms(list) {
		const map = /* @__PURE__ */ new Map();
		for (const t of list) addTerm(map, t.mono, t.coef);
		return new Poly(map);
	}
	static const(c) {
		return Poly.fromTerms([{
			mono: [],
			coef: c
		}]);
	}
	static sym(name) {
		return Poly.fromTerms([{
			mono: [[internAtom({
				kind: "sym",
				name
			}), 1]],
			coef: 1
		}]);
	}
	static sin(u) {
		return trig("sin", u);
	}
	static cos(u) {
		return trig("cos", u);
	}
	isZero() {
		return this.terms.size === 0;
	}
	/** Numeric value if the polynomial is a constant, else null. */
	constantValue() {
		if (this.terms.size === 0) return 0;
		if (this.terms.size === 1) {
			const t = this.terms.values().next().value;
			if (t.mono.length === 0) return t.coef;
		}
		return null;
	}
	add(o) {
		const map = new Map(this.terms);
		for (const t of o.terms.values()) addTerm(map, t.mono, t.coef);
		return new Poly(map);
	}
	sub(o) {
		return this.add(o.scale(-1));
	}
	scale(c) {
		if (c === 0) return Poly.zero;
		const map = /* @__PURE__ */ new Map();
		for (const [k, t] of this.terms) map.set(k, {
			mono: t.mono,
			coef: t.coef * c
		});
		return new Poly(map);
	}
	mul(o) {
		const map = /* @__PURE__ */ new Map();
		for (const a of this.terms.values()) for (const b of o.terms.values()) addTerm(map, mulMono(a.mono, b.mono), a.coef * b.coef);
		return new Poly(map);
	}
	/** ∂/∂name, treating every other symbol as independent. */
	diff(name) {
		const map = /* @__PURE__ */ new Map();
		for (const t of this.terms.values()) for (const [key, p] of t.mono) {
			const atom = atomOf(key);
			const rest = shiftMono(t.mono, key, -1);
			if (atom.kind === "sym") {
				if (atom.name === name) addTerm(map, rest, t.coef * p);
				continue;
			}
			const c = atom.arg.find(([n]) => n === name)?.[1] ?? 0;
			if (c === 0) continue;
			const other = trig(atom.kind === "sin" ? "cos" : "sin", atom.arg);
			const sign = atom.kind === "sin" ? 1 : -1;
			for (const ot of other.terms.values()) addTerm(map, mulMono(rest, ot.mono), t.coef * p * c * sign * ot.coef);
		}
		return new Poly(map);
	}
	/** Does the expression depend on the symbol (directly or through a trig argument)? */
	dependsOn(name) {
		for (const t of this.terms.values()) for (const [key] of t.mono) {
			const a = atomOf(key);
			if (a.kind === "sym" ? a.name === name : a.arg.some(([n]) => n === name)) return true;
		}
		return false;
	}
	evaluate(env) {
		let sum = 0;
		for (const t of this.terms.values()) {
			let v = t.coef;
			for (const [key, p] of t.mono) v *= atomValue(atomOf(key), env) ** p;
			sum += v;
		}
		return sum;
	}
};
function atomValue(a, env) {
	if (a.kind === "sym") {
		const v = env[a.name];
		if (v === void 0) throw new Error(`no value for ${a.name}`);
		return v;
	}
	let u = 0;
	for (const [n, c] of a.arg) {
		const v = env[n];
		if (v === void 0) throw new Error(`no value for ${n}`);
		u += c * v;
	}
	return a.kind === "sin" ? Math.sin(u) : Math.cos(u);
}
function addTerm(map, mono, coef) {
	if (coef === 0) return;
	const key = monoKey(mono);
	const c = (map.get(key)?.coef ?? 0) + coef;
	if (Math.abs(c) < EPS) map.delete(key);
	else map.set(key, {
		mono,
		coef: c
	});
}
function normaliseLin(u) {
	const acc = /* @__PURE__ */ new Map();
	for (const [n, c] of u) acc.set(n, (acc.get(n) ?? 0) + c);
	return [...acc].filter(([, c]) => Math.abs(c) > EPS).sort((a, b) => a[0] < b[0] ? -1 : 1);
}
/** sin/cos with canonical argument: sorted, leading coefficient positive. */
function trig(kind, u) {
	let arg = normaliseLin(u);
	if (arg.length === 0) return kind === "sin" ? Poly.zero : Poly.const(1);
	let sign = 1;
	if (arg[0][1] < 0) {
		arg = arg.map(([n, c]) => [n, -c]);
		if (kind === "sin") sign = -1;
	}
	const key = internAtom({
		kind,
		arg
	});
	return Poly.fromTerms([{
		mono: [[key, 1]],
		coef: sign
	}]);
}
function linAdd(a, b, sb = 1) {
	return normaliseLin([...a, ...b.map(([n, c]) => [n, c * sb])]);
}
/** Total time derivative of an expression in the coordinates: Σ ∂P/∂qⱼ · q̇ⱼ. */
function timeDerivative(p, coords, vels) {
	let out = Poly.zero;
	coords.forEach((q, j) => {
		if (p.dependsOn(q)) out = out.add(p.diff(q).mul(Poly.sym(vels[j])));
	});
	return out;
}
function close(a, b) {
	return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
}
/**
* Apply sin²u + cos²u = 1 and the angle-addition identities
*   cos u cos v ± sin u sin v = cos(u ∓ v),  sin u cos v ∓ cos u sin v = sin(u ∓ v)
* wherever two terms match exactly, until nothing changes.
*/
function trigSimplify(p) {
	let cur = p;
	for (let iter = 0; iter < 50; iter++) {
		const next = simplifyPass(cur);
		if (!next) return cur;
		cur = next;
	}
	return cur;
}
function simplifyPass(p) {
	const pass = new TrigPass(p);
	for (const key of [...pass.map.keys()].sort()) pass.at(key);
	return pass.changed ? Poly.fromTerms(pass.map.values()) : null;
}
/** One pass of trigSimplify over a polynomial's terms, rewriting each that matches a partner term. */
var TrigPass = class {
	map;
	changed = false;
	constructor(p) {
		this.map = new Map(p.terms);
	}
	take(mono) {
		return this.map.get(monoKey(mono));
	}
	/** The term at `key` (if still there), simplified with a partner: sin² + cos² first, then angle addition. */
	at(key) {
		const t = this.map.get(key);
		if (!t) return;
		const trigs = t.mono.filter(([k]) => atomOf(k).kind !== "sym");
		if (!trigs.some(([k, pw]) => this.pythagoras(t, k, pw))) this.angleAddition(t, trigs);
	}
	/** sin²u · rest + cos²u · rest = rest, driven from the sin² side. */
	pythagoras(t, k, pw) {
		const a = atomOf(k);
		if (a.kind !== "sin" || pw < 2) return false;
		const rest = shiftMono(t.mono, k, -2);
		const partnerMono = shiftMono(rest, internAtom({
			kind: "cos",
			arg: a.arg
		}), 2);
		const partner = this.take(partnerMono);
		if (!partner || !close(partner.coef, t.coef)) return false;
		this.map.delete(monoKey(t.mono));
		this.map.delete(monoKey(partnerMono));
		addTerm(this.map, rest, t.coef);
		return this.changed = true;
	}
	/** The angle-addition identities over pairs of distinct trig atoms of the term; at most one rewrite. */
	angleAddition(t, trigs) {
		for (let i = 0; i < trigs.length; i++) for (let j = 0; j < trigs.length; j++) if (i !== j && this.pair(t, trigs[i][0], trigs[j][0], i < j)) return;
	}
	/**
	* cos u cos v ± sin u sin v = cos(u ∓ v) (each pair once: `first`), sin u cos v ∓ cos u sin v = sin(u ∓ v),
	* for the term's atoms k1 = f(u), k2 = g(v); whether it rewrote.
	*/
	pair(t, k1, k2, first) {
		const [a1, a2] = [atomOf(k1), atomOf(k2)];
		const [u, v] = [a1.arg, a2.arg];
		if (linKey(u) === linKey(v)) return false;
		const rest = shiftMono(shiftMono(t.mono, k1, -1), k2, -1);
		const sinV = internAtom({
			kind: "sin",
			arg: v
		});
		if (a1.kind === "cos" && a2.kind === "cos" && first) return this.combine(t, rest, shiftMono(shiftMono(rest, internAtom({
			kind: "sin",
			arg: u
		}), 1), sinV, 1), "cos", u, v, 1);
		if (a1.kind === "sin" && a2.kind === "cos") return this.combine(t, rest, shiftMono(shiftMono(rest, internAtom({
			kind: "cos",
			arg: u
		}), 1), sinV, 1), "sin", u, v, -1);
		return false;
	}
	/**
	* If the partner term matches with coefficient ±(sign · t's), replace both by kind(u ∓ v) · rest:
	* u − v when the partner's coefficient is sign · t's, u + v when it is −sign · t's.
	*/
	combine(t, rest, partnerMono, kind, u, v, sign) {
		const partner = this.take(partnerMono);
		if (!partner) return false;
		const minus = close(partner.coef, sign * t.coef);
		if (!minus && !close(partner.coef, -sign * t.coef)) return false;
		this.map.delete(monoKey(t.mono));
		this.map.delete(monoKey(partnerMono));
		for (const nt of trig(kind, linAdd(u, v, minus ? -1 : 1)).mul(Poly.fromTerms([{
			mono: rest,
			coef: t.coef
		}])).terms.values()) addTerm(this.map, nt.mono, nt.coef);
		return this.changed = true;
	}
};
// src/mechanics/chips/anchors.ts
/** The anchor of a point `at` on a body (null: the ground), or null if the body is not in the design. */
function anchorOn(d, on, at) {
	if (!on) return {
		kind: "world",
		x: at[0],
		y: at[1]
	};
	if (on.kind === "link") {
		const l = d.links.find((x) => x.id === on.id);
		return l ? {
			kind: "bar",
			a: l.a,
			b: l.b,
			u: at[0],
			v: at[1]
		} : null;
	}
	const g = d.gears.find((x) => x.id === on.id);
	if (!g || on.kind === "motor" && !g.motor) return null;
	return {
		kind: on.kind === "motor" ? "housing" : "gear",
		center: g.center,
		gear: g.id,
		u: at[0],
		v: at[1]
	};
}
/** Where a chip is fixed. */
var chipAnchor = (d, c) => anchorOn(d, c.on, c.at);
/** Where a wire's far end is: the motor's axle (for a motor or its PID controller), or the point on the part it senses. */
function wireEndAnchor(d, w) {
	const t = w.to;
	if (t.kind !== "sensor") {
		const g = d.gears.find((x) => x.id === t.gear);
		if (!g?.motor || t.kind === "pid" && !g.motor.pid) return null;
		return {
			kind: "point",
			id: g.center
		};
	}
	if (t.body.kind === "point") return d.points.some((p) => p.id === t.body.id) ? {
		kind: "point",
		id: t.body.id
	} : null;
	return anchorOn(d, {
		kind: t.body.kind,
		id: t.body.id
	}, t.at);
}
/** Place an anchor at a pose: writes x, y into out[k], out[k + 1]. */
function placeAnchor(an, pose, out, k) {
	switch (an.kind) {
		case "world":
			out[k] = an.x;
			out[k + 1] = an.y;
			return;
		case "point":
			out[k] = pose.x(an.id);
			out[k + 1] = pose.y(an.id);
			return;
		case "bar": {
			const [ax, ay] = [pose.x(an.a), pose.y(an.a)];
			let [dx, dy] = [pose.x(an.b) - ax, pose.y(an.b) - ay];
			const L = Math.hypot(dx, dy) || 1;
			[dx, dy] = [dx / L, dy / L];
			out[k] = ax + an.u * dx - an.v * dy;
			out[k + 1] = ay + an.u * dy + an.v * dx;
			return;
		}
		default: {
			const t = an.kind === "gear" ? pose.gearAngle(an.gear) : pose.motorAngle(an.gear);
			const [c, s] = [Math.cos(t), Math.sin(t)];
			out[k] = pose.x(an.center) + an.u * c - an.v * s;
			out[k + 1] = pose.y(an.center) + an.u * s + an.v * c;
		}
	}
}
/** The fields of a sensed part's state: a joint's position and velocity; a body's angle and turn rate too; a propeller's spin too. */
function bodyFields(d, body) {
	if (body.kind === "point") return [
		"x",
		"y",
		"vx",
		"vy"
	];
	return body.kind === "gear" && !!d.gears.find((g) => g.id === body.id)?.propeller ? [
		"x",
		"y",
		"theta",
		"vx",
		"vy",
		"omega",
		"spin"
	] : [
		"x",
		"y",
		"theta",
		"vx",
		"vy",
		"omega"
	];
}
/** A wire's topics: a motor's command and state, a controller's target and state, or a part's state. */
function wireTopics(d, w) {
	const name = wireName(d, w);
	const t = w.to;
	if (t.kind === "motor") return [{
		name: `${name}/command`,
		type: "std_msgs/Float64",
		dir: "out",
		wire: w.id,
		fields: ["data"]
	}, {
		name: `${name}/state`,
		type: "sensor_msgs/JointState",
		dir: "in",
		wire: w.id,
		fields: [
			"position",
			"velocity",
			"effort"
		]
	}];
	if (t.kind === "pid") return [{
		name: `${name}/target`,
		type: "std_msgs/Float64",
		dir: "out",
		wire: w.id,
		fields: ["data"]
	}, {
		name: `${name}/state`,
		type: "linkage_msgs/PidState",
		dir: "in",
		wire: w.id,
		fields: [
			"measurement",
			"target",
			"error",
			"output"
		]
	}];
	return [{
		name: `${name}/state`,
		type: "linkage_msgs/BodyState",
		dir: "in",
		wire: w.id,
		fields: bodyFields(d, t.body)
	}];
}
/** A chip's manifest: its wires' topics, in the order of the wires' ids. */
function manifestOf(d, chip) {
	const wires = (d.wires ?? []).filter((w) => w.chip === chip.id).sort((a, b) => a.id - b.id);
	return {
		version: 1,
		chip: chip.id,
		namespace: `/chip_${chipLabel(chip.id).toLowerCase()}`,
		rateHz: chip.rateHz,
		topics: wires.flatMap((w) => wireTopics(d, w))
	};
}
/** The topics a chip reads, in order: the order of `TickInputs.read`. */
var readTopics = (m) => m.topics.filter((t) => t.dir === "in");
/** The topics a chip publishes, in order: the order of `TickOutputs.write`. */
var writeTopics = (m) => m.topics.filter((t) => t.dir === "out");
// src/mechanics/io/npz.ts
var DESCR = {
	"<f8": [Float64Array, 8],
	"<f4": [Float32Array, 4],
	"<i4": [Int32Array, 4],
	"<u4": [Uint32Array, 4],
	"<i2": [Int16Array, 2],
	"<u2": [Uint16Array, 2],
	"|i1": [Int8Array, 1],
	"|u1": [Uint8Array, 1],
	"|b1": [Uint8Array, 1]
};
/** Each typed array's `.npy` type (a Uint8Array, and anything else, '|u1'). */
var DESCR_OF = [
	[Float64Array, "<f8"],
	[Float32Array, "<f4"],
	[Int32Array, "<i4"],
	[Uint32Array, "<u4"],
	[Int16Array, "<i2"],
	[Uint16Array, "<u2"],
	[Int8Array, "|i1"]
];
function descrOf(a) {
	return DESCR_OF.find(([Ctor]) => a instanceof Ctor)?.[1] ?? "|u1";
}
var text = new TextEncoder();
var untext = new TextDecoder();
/** An array as `.npy` bytes (format 1.0), 1-D unless a shape is given. */
function writeNpy(data, shape = [data.length]) {
	const dims = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(", ")})`;
	let header = `{'descr': '${descrOf(data)}', 'fortran_order': False, 'shape': ${dims}, }`;
	const pad = 64 - (10 + header.length + 1) % 64;
	header += " ".repeat(pad % 64) + "\n";
	const h = text.encode(header);
	const out = new Uint8Array(10 + h.length + data.byteLength);
	out.set([
		147,
		78,
		85,
		77,
		80,
		89,
		1,
		0
	], 0);
	new DataView(out.buffer).setUint16(8, h.length, true);
	out.set(h, 10);
	out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 10 + h.length);
	return out;
}
/** An array from `.npy` bytes. */
function readNpy(bytes) {
	const { descr, shape, start } = npyHeader(bytes);
	const body = new Uint8Array(bytes.subarray(start));
	const count = shape.reduce((a, b) => a * b, 1);
	if (descr === "<i8" || descr === "<u8") return {
		data: int64s(body, count, descr === "<i8"),
		shape
	};
	const kind = DESCR[descr];
	if (!kind) throw new Error(`.npy of type ${descr} is not supported`);
	const [Ctor, size] = kind;
	return {
		data: new Ctor(body.buffer.slice(0, count * size)),
		shape
	};
}
/** A `.npy` file's element type, shape, and where its data starts. */
function npyHeader(bytes) {
	if (bytes[0] !== 147 || untext.decode(bytes.subarray(1, 6)) !== "NUMPY") throw new Error("not a .npy array");
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const [hlen, start] = bytes[6] === 1 ? [dv.getUint16(8, true), 10] : [dv.getUint32(8, true), 12];
	const header = untext.decode(bytes.subarray(start, start + hlen));
	if (/'fortran_order':\s*True/.test(header)) throw new Error(".npy in Fortran order is not supported");
	return {
		descr: /'descr':\s*'([^']+)'/.exec(header)?.[1] ?? "",
		shape: (/'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean).map(Number),
		start: start + hlen
	};
}
/** 64-bit integers (signed or not) as doubles. */
function int64s(body, count, signed) {
	const dvb = new DataView(body.buffer);
	const data = new Float64Array(count);
	for (let i = 0; i < count; i++) data[i] = Number(signed ? dvb.getBigInt64(8 * i, true) : dvb.getBigUint64(8 * i, true));
	return data;
}
var CRC_TABLE = (() => {
	const t = /* @__PURE__ */ new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc32(b) {
	let c = 4294967295;
	for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ c >>> 8;
	return (c ^ 4294967295) >>> 0;
}
/** Files as an uncompressed zip archive. */
function writeZip(files) {
	const parts = [];
	const central = [];
	let offset = 0;
	for (const f of files) {
		const name = text.encode(f.name);
		const crc = crc32(f.data);
		const local = new Uint8Array(30 + name.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 67324752, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(12, 33, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, f.data.length, true);
		lv.setUint32(22, f.data.length, true);
		lv.setUint16(26, name.length, true);
		local.set(name, 30);
		const cd = new Uint8Array(46 + name.length);
		const cv = new DataView(cd.buffer);
		cv.setUint32(0, 33639248, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(14, 33, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, f.data.length, true);
		cv.setUint32(24, f.data.length, true);
		cv.setUint16(28, name.length, true);
		cv.setUint32(42, offset, true);
		cd.set(name, 46);
		parts.push(local, f.data);
		central.push(cd);
		offset += local.length + f.data.length;
	}
	const cdSize = central.reduce((a, c) => a + c.length, 0);
	const end = /* @__PURE__ */ new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 101010256, true);
	ev.setUint16(8, files.length, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);
	const out = new Uint8Array(offset + cdSize + 22);
	let k = 0;
	for (const p of [
		...parts,
		...central,
		end
	]) {
		out.set(p, k);
		k += p.length;
	}
	return out;
}
/** The files of a zip archive, by name (stored or deflated entries). */
async function readZip(bytes) {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let e = bytes.length - 22;
	while (e >= 0 && dv.getUint32(e, true) !== 101010256) e--;
	if (e < 0) throw new Error("not a zip archive");
	const count = dv.getUint16(e + 10, true);
	let p = dv.getUint32(e + 16, true);
	const out = /* @__PURE__ */ new Map();
	for (let i = 0; i < count; i++) {
		if (dv.getUint32(p, true) !== 33639248) throw new Error("a damaged zip archive");
		const method = dv.getUint16(p + 10, true);
		const size = dv.getUint32(p + 20, true);
		const nameLen = dv.getUint16(p + 28, true);
		const extraLen = dv.getUint16(p + 30, true);
		const commentLen = dv.getUint16(p + 32, true);
		const local = dv.getUint32(p + 42, true);
		const name = untext.decode(bytes.subarray(p + 46, p + 46 + nameLen));
		const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
		const raw = bytes.subarray(start, start + size);
		if (method === 0) out.set(name, raw);
		else if (method === 8) out.set(name, await inflate(raw));
		else throw new Error(`zip entry ${name}: compression method ${method} is not supported`);
		p += 46 + nameLen + extraLen + commentLen;
	}
	return out;
}
async function inflate(raw) {
	const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
/** A `.npz` archive: arrays (by name, `.npy` added) and JSON values (as `name.json`). */
function writeNpz(arrays, json = {}) {
	return writeZip([...Object.entries(json).map(([name, v]) => ({
		name: `${name}.json`,
		data: text.encode(JSON.stringify(v))
	})), ...Object.entries(arrays).map(([name, a]) => ({
		name: `${name}.npy`,
		data: "shape" in a && !ArrayBuffer.isView(a) ? writeNpy(a.data, a.shape) : writeNpy(a)
	}))]);
}
/** A `.npz` archive's arrays (by name, without `.npy`) and JSON values (without `.json`). */
async function readNpz(bytes) {
	const files = await readZip(bytes);
	const arrays = /* @__PURE__ */ new Map();
	const json = /* @__PURE__ */ new Map();
	for (const [name, data] of files) if (name.endsWith(".npy")) arrays.set(name.slice(0, -4), readNpy(data));
	else if (name.endsWith(".json")) json.set(name.slice(0, -5), JSON.parse(untext.decode(data)));
	return {
		arrays,
		json
	};
}
/**
* A 64-bit FNV-1a hash of byte chunks, as 16 hex digits: computed in two 32-bit halves (h · prime,
* the prime being 2⁴⁰ + 0x1b3, is h · 0x1b3 plus h shifted 40 bits), fast enough for packages of
* several MB.
*/
function fnv1a64(chunks) {
	let hi = 3421674724;
	let lo = 2216829733;
	for (const c of chunks) for (let i = 0; i < c.length; i++) {
		lo = (lo ^ c[i]) >>> 0;
		const shifted = lo << 8 >>> 0;
		const l0 = (lo & 65535) * 435;
		const l1 = (lo >>> 16) * 435 + (l0 >>> 16);
		lo = ((l1 & 65535) << 16 | l0 & 65535) >>> 0;
		hi = Math.imul(hi, 435) + Math.floor(l1 / 65536) + shifted >>> 0;
	}
	return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}
// src/mechanics/run/controllerSpecs.ts
/**
* The PID controllers of a design, as the simulator runs them: each controller's motor, sensor,
* gains, limit and target. A pure function of the design, so a run without the page (training)
* builds them as the app does.
*
* @module
*/
/** How the simulator reads a quantity on a part (see Sensors), or null if the part is gone. */
function sensorSpecOf(d, body, quantity) {
	if (body.kind === "point") return {
		quantity,
		point: body.id
	};
	if (body.kind === "link") {
		const l = d.links.find((x) => x.id === body.id);
		return l ? {
			quantity,
			a: l.a,
			b: l.b
		} : null;
	}
	const g = d.gears.find((x) => x.id === body.id);
	return g ? {
		quantity,
		gear: g.id,
		center: g.center,
		angle0: g.propeller?.angle ?? 0
	} : null;
}
/** The PID controllers with a sensor, as the simulator takes them. */
function controllerSpecs(d) {
	return d.gears.flatMap((g) => {
		const pc = g.motor?.pid;
		if (!pc?.sensor) return [];
		const sensor = sensorSpecOf(d, pc.sensor.body, pc.sensor.quantity);
		if (!sensor) return [];
		return [{
			motor: g.id,
			sensor,
			kp: pc.kp,
			ki: pc.ki,
			kd: pc.kd,
			max: Math.abs(g.motor.torque),
			target: pidTarget(pc),
			direction: pc.direction ?? "auto"
		}];
	});
}
// src/mechanics/derive/Topology.ts
/**
* The parts of a design the derivation uses, and how they connect: bars and springs between joints
* that exist, gears with the joints on them, joins between bodies, and the joints that take part.
*
* @module
*/
/** A ground rail's direction in radians, folded to [0, π), or null if the joint has none (or its rail is on a body). */
function groundRail(p) {
	const r = railOf(p);
	if (!r || r.on) return null;
	return (r.angle % 180 + 180) % 180 * (Math.PI / 180);
}
/** Whether a rail direction (rad) is the axis direction `target`. */
var isAxis = (a, target) => Math.abs(a - target) < 1e-9;
var push = (m, k, v) => m.set(k, [...m.get(k) ?? [], v]);
var Topology = class {
	design;
	pointById;
	/** Bars between two different joints that exist. */
	links;
	linkById;
	springs;
	/** Gears whose centre exists: rigid bodies made of a centre joint plus the joints pinned onto them. */
	gears;
	gearById;
	joins;
	/** Each gear's joints: its centre first, then the joints pinned onto it. */
	gearJoints;
	/** The gears each joint belongs to. */
	gearsAt = /* @__PURE__ */ new Map();
	/** Joints on a bar or a gear. */
	bodyIds;
	/** Joints that take part, by id: on a body or a spring, or carrying a mass. */
	active;
	/** The bars at each joint. */
	adjacency = /* @__PURE__ */ new Map();
	/** Motor housings (not a propeller's, which is its hub) by their gear's centre. */
	housingsAt = /* @__PURE__ */ new Map();
	constructor(design) {
		this.design = design;
		const pointById = this.pointById = new Map(design.points.map((p) => [p.id, p]));
		const valid = (s) => s.a !== s.b && pointById.has(s.a) && pointById.has(s.b);
		this.links = design.links.filter(valid);
		this.linkById = new Map(this.links.map((l) => [l.id, l]));
		this.springs = (design.springs ?? []).filter(valid);
		this.gears = (design.gears ?? []).filter((gr) => pointById.has(gr.center));
		this.gearById = new Map(this.gears.map((gr) => [gr.id, gr]));
		this.joins = (design.joins ?? []).map((j) => ({
			id: j.id,
			a: this.asBody(j.a),
			b: this.asBody(j.b)
		}));
		this.gearJoints = this.jointsOnGears();
		this.bodyIds = /* @__PURE__ */ new Set([...this.links.flatMap((l) => [l.a, l.b]), ...this.gearsAt.keys()]);
		this.active = this.activeJoints();
		for (const l of this.links) for (const end of [l.a, l.b]) push(this.adjacency, end, l);
		for (const gr of this.gears) if (gr.motor && !gr.propeller) push(this.housingsAt, gr.center, gr);
	}
	/** Each gear's joints (its centre, then the joints pinned onto it), and each joint's gears into gearsAt. */
	jointsOnGears() {
		const joints = new Map(this.gears.map((gr) => [gr.id, [gr.center]]));
		for (const p of this.design.points) if (this.pinnedOnGear(p)) joints.get(p.gear).push(p.id);
		for (const [gid, ids] of joints) for (const id of ids) push(this.gearsAt, id, gid);
		return joints;
	}
	/** Joints on a body or a spring, or carrying a mass (a particle even with nothing attached), by id. */
	activeJoints() {
		const ids = /* @__PURE__ */ new Set([
			...this.bodyIds,
			...this.springs.flatMap((s) => [s.a, s.b]),
			...this.design.points.filter((p) => p.mass > 0).map((p) => p.id)
		]);
		return this.design.points.filter((p) => ids.has(p.id)).sort((a, b) => a.id - b.id);
	}
	/** A joint pinned onto a gear other than as its centre. */
	pinnedOnGear(p) {
		const gr = p.gear === void 0 ? void 0 : this.gearById.get(p.gear);
		return !!gr && gr.center !== p.id;
	}
	/** A propeller's motor housing is its hub: joining the motor joins the propeller. */
	asBody(r) {
		return r.kind === "motor" && this.gearById.get(r.id)?.propeller ? {
			kind: "gear",
			id: r.id
		} : r;
	}
	/** Whether a gear's own frame cannot turn: a locked gear, or a propeller whose motor is mounted on the ground (its hub). */
	hubFixed(gr) {
		return gr.propeller ? !!gr.motor && gr.motor.mounted !== false : !!gr.locked;
	}
	/** Whether a body of a join exists: a bar, a gear, or a gear's motor. */
	exists(r) {
		if (r.kind === "link") return this.linkById.has(r.id);
		if (r.kind === "gear") return this.gearById.has(r.id);
		return !!this.gearById.get(r.id)?.motor;
	}
};
// src/mechanics/derive/Placement.ts
/**
* The generalized coordinates and every joint's position in them: placed from the ground (and
* from a seed joint of each floating part) through bars, gears and joined groups, a spanning forest
* of the joint graph. A joint reached a second way closes a loop: a constraint. Afterwards it says
* how any body is turned and where it is (bodyFrame), for the constraints added later.
*
* @module
*/
/** Rot(θ)(u, v), given cos θ and sin θ. */
var rotate = (cos, sin, [u, v]) => [u.mul(cos).sub(v.mul(sin)), u.mul(sin).add(v.mul(cos))];
/** cos θ and sin θ of a coordinate, or of no turn. */
var cosSin = (sym) => sym ? [Poly.cos([[sym, 1]]), Poly.sin([[sym, 1]])] : [Poly.const(1), Poly.zero];
var Placement = class {
	top;
	par;
	groups;
	warnings;
	coords = [];
	positions = /* @__PURE__ */ new Map();
	constraints = [];
	/** Bars whose absolute angle is a coordinate, and that coordinate's symbol. */
	barAngle = /* @__PURE__ */ new Map();
	/** Rotation of every placed gear (Poly.zero when locked). */
	gearAngle = /* @__PURE__ */ new Map();
	/** The coordinate symbol a gear's frame turns with (its own φ, or its group's), null if it cannot turn. */
	gearSym = /* @__PURE__ */ new Map();
	/** Rotation ψ of each motor housing since the drawing, by its gear's id, and the symbol it turns with. */
	housingAngle = /* @__PURE__ */ new Map();
	housingSym = /* @__PURE__ */ new Map();
	/** Bars of a group other than its reference bar: their angle is the group's coordinate plus `off`. */
	groupBar = /* @__PURE__ */ new Map();
	groupPlaced = /* @__PURE__ */ new Set();
	queue = [];
	visitedLink = /* @__PURE__ */ new Set();
	constructor(top, par, groups, warnings) {
		this.top = top;
		this.par = par;
		this.groups = groups;
		this.warnings = warnings;
	}
	/** A new coordinate, as a symbol. */
	coord(sym, base, sub, kind, initial) {
		const latex = `${base}_{${sub}}`;
		defineSymbol(sym, latex, "coord");
		defineSymbol(`${sym}_d`, `\\dot{${base}}_{${sub}}`, "vel");
		this.coords.push({
			sym,
			vel: `${sym}_d`,
			latex,
			base,
			sub,
			kind,
			initial
		});
		return Poly.sym(sym);
	}
	/** Places every joint: from the ground first, then from a seed of each floating part. */
	placeAll() {
		this.placeAnchors();
		this.propagate();
		for (let unplaced = this.unplaced(); unplaced.length; unplaced = this.unplaced()) {
			const seed = unplaced.find((p) => groundRail(p) !== null) ?? unplaced[0];
			this.positions.set(seed.id, this.seedPosition(seed));
			this.queue.push(seed.id);
			this.propagate();
		}
	}
	unplaced() {
		return this.top.active.filter((p) => !this.positions.has(p.id));
	}
	placeAnchors() {
		for (const p of this.top.active) if (p.kind === "fixed") {
			this.positions.set(p.id, [this.par.anchorX(p), this.par.anchorY(p)]);
			this.queue.push(p.id);
		} else if (!this.top.bodyIds.has(p.id) && p.mass <= 0) {
			this.positions.set(p.id, [this.par.anchorX(p), this.par.anchorY(p)]);
			this.warnings.push(`Joint ${pointLabel(p.id)} has no mass and no bars, so it is held in place as a spring anchor.`);
		}
	}
	/** A floating part's seed joint: free (x, y), or one coordinate along its ground rail. */
	seedPosition(seed) {
		const lab = pointLabel(seed.id);
		const a = groundRail(seed);
		const x = () => this.coord(`x${seed.id}`, "x", lab, "x", seed.x);
		const y = () => this.coord(`y${seed.id}`, "y", lab, "y", seed.y);
		if (a === null) return [x(), y()];
		if (isAxis(a, Math.PI / 2)) return [this.par.anchorX(seed), y()];
		if (isAxis(a, 0)) return [x(), this.par.anchorY(seed)];
		const s = this.coord(`s${seed.id}`, "s", lab, "s", 0);
		return [this.par.anchorX(seed).add(s.scale(Math.cos(a))), this.par.anchorY(seed).add(s.scale(Math.sin(a)))];
	}
	/** Places what the queued joints carry, breadth first. */
	propagate() {
		while (this.queue.length) {
			const pid = this.queue.shift();
			this.placeBodiesAt(pid);
			for (const l of this.top.adjacency.get(pid) ?? []) this.followBar(l, pid);
		}
	}
	/** The groups, gears and motor housings at a placed joint, if not placed yet. */
	placeBodiesAt(pid) {
		for (const gi of this.groups.groupsAt.get(pid) ?? []) if (!this.groupPlaced.has(gi)) this.placeGroup(gi, pid);
		for (const gid of this.top.gearsAt.get(pid) ?? []) if (!this.gearAngle.has(gid)) this.placeGear(gid, pid);
		for (const gr of this.top.housingsAt.get(pid) ?? []) if (!this.housingAngle.has(gr.id)) this.placeHousing(gr);
	}
	/** A bar from a placed joint: a tree bar places its other end, a loop bar becomes a constraint. */
	followBar(l, pid) {
		if (this.visitedLink.has(l.id)) return;
		this.visitedLink.add(l.id);
		const otherId = l.a === pid ? l.b : l.a;
		if (this.positions.has(otherId)) this.closeLoop(l, pid, otherId);
		else this.treeBar(l, pid, otherId);
	}
	/** A tree bar: its absolute angle, measured from end a towards end b, is a coordinate. */
	treeBar(l, pid, otherId) {
		const [a, b] = [this.top.pointById.get(l.a), this.top.pointById.get(l.b)];
		const th = `th${l.id}`;
		this.coord(th, "\\theta", linkLabel(l.id), "angle", Math.atan2(b.y - a.y, b.x - a.x));
		this.barAngle.set(l.id, th);
		const L = this.par.linkLen.get(l.id);
		const s = l.a === pid ? 1 : -1;
		const [px, py] = this.positions.get(pid);
		const pos = [px.add(L.mul(Poly.cos([[th, 1]])).scale(s)), py.add(L.mul(Poly.sin([[th, 1]])).scale(s))];
		this.positions.set(otherId, pos);
		this.lockConstraints(this.top.pointById.get(otherId), pos, `reached through bar ${linkLabel(l.id)}`);
		this.queue.push(otherId);
	}
	/** Both ends of a bar already placed: the bar closes a loop, so its length is a constraint. */
	closeLoop(l, pid, otherId) {
		const [px, py] = this.positions.get(pid);
		const [ox, oy] = this.positions.get(otherId);
		const [dx, dy] = [ox.sub(px), oy.sub(py)];
		const L = this.par.linkLen.get(l.id);
		this.constraints.push({
			phi: dx.mul(dx).add(dy.mul(dy)).sub(L.mul(L)),
			reason: `bar ${linkLabel(l.id)} closes a loop: |r_${pointLabel(otherId)} − r_${pointLabel(pid)}| = L_${linkLabel(l.id)}`,
			loop: {
				dx,
				dy,
				L,
				bar: l.id
			}
		});
	}
	/** A joint placed through a body is held as its own kind requires: fixed, or on a ground rail. */
	lockConstraints(p, [x, y], via) {
		const lab = pointLabel(p.id);
		const [ax, ay] = [() => x.sub(this.par.anchorX(p)), () => y.sub(this.par.anchorY(p))];
		if (p.kind === "fixed") {
			this.constraints.push({
				phi: ax(),
				reason: `joint ${lab}: x locked (${via})`
			}, {
				phi: ay(),
				reason: `joint ${lab}: y locked (${via})`
			});
			return;
		}
		const a = groundRail(p);
		if (a === null) return;
		if (isAxis(a, Math.PI / 2)) this.constraints.push({
			phi: ax(),
			reason: `joint ${lab}: x locked, on a vertical rail (${via})`
		});
		else if (isAxis(a, 0)) this.constraints.push({
			phi: ay(),
			reason: `joint ${lab}: y locked, on a horizontal rail (${via})`
		});
		else this.constraints.push({
			phi: ax().scale(-Math.sin(a)).add(ay().scale(Math.cos(a))),
			reason: `joint ${lab}: slides on a ground rail at ${(a * 180 / Math.PI).toFixed(1)}° (${via})`
		});
	}
	/** A joint of a body placed at `pos`: placed if new, else the body closes a loop (two constraints). */
	reach(pid, pos, on) {
		const known = this.positions.get(pid);
		if (!known) {
			this.positions.set(pid, pos);
			this.lockConstraints(this.top.pointById.get(pid), pos, `on ${on}`);
			this.queue.push(pid);
			return;
		}
		const why = `joint ${pointLabel(pid)} on ${on} closes a loop`;
		this.constraints.push({
			phi: pos[0].sub(known[0]),
			reason: `${why} (x)`
		}, {
			phi: pos[1].sub(known[1]),
			reason: `${why} (y)`
		});
	}
	/** A gear's own turn φ (a propeller's hub turns by θ in the plane; its blades' spin is φ). */
	gearCoordinate(gr) {
		const lab = gearLabel(gr.id);
		return gr.propeller ? this.coord(`ph${gr.id}`, "\\theta", `P${lab}`, "angle", 0) : this.coord(`ph${gr.id}`, "\\varphi", lab, "angle", 0);
	}
	/** Places a whole gear from one of its joints that is already placed. */
	placeGear(gid, fromPid) {
		const gr = this.top.gearById.get(gid);
		const fixed = this.top.hubFixed(gr);
		const sym = fixed ? null : `ph${gid}`;
		this.gearAngle.set(gid, fixed ? Poly.zero : this.gearCoordinate(gr));
		this.gearSym.set(gid, sym);
		const [cos, sin] = cosSin(sym);
		const [fx, fy] = this.positions.get(fromPid);
		const [fu, fv] = rotate(cos, sin, this.par.pinOffset(gid, fromPid));
		const [cx, cy] = [fx.sub(fu), fy.sub(fv)];
		for (const pid of this.top.gearJoints.get(gid)) {
			if (pid === fromPid) continue;
			const [ou, ov] = rotate(cos, sin, this.par.pinOffset(gid, pid));
			this.reach(pid, [cx.add(ou), cy.add(ov)], `gear ${gearLabel(gid)}`);
		}
	}
	/** A group's frame: its first bar's direction (drawn at th0), or its first gear's; turning by a coordinate unless it holds a locked gear. */
	groupFrame(G) {
		const locked = G.gears.some((g) => g.locked && !g.propeller);
		const ref = G.bars[0];
		const refDisk = G.gears[0] ?? G.housings[0];
		const origin = this.top.pointById.get(ref ? ref.a : refDisk.center);
		const end = ref && this.top.pointById.get(ref.b);
		const th0 = end ? Math.atan2(end.y - origin.y, end.x - origin.x) : 0;
		if (locked) return {
			ref,
			origin,
			th0,
			sym: null
		};
		if (ref) {
			this.coord(`th${ref.id}`, "\\theta", linkLabel(ref.id), "angle", th0);
			this.barAngle.set(ref.id, `th${ref.id}`);
			return {
				ref,
				origin,
				th0,
				sym: `th${ref.id}`
			};
		}
		if (G.gears.length) {
			this.gearCoordinate(G.gears[0]);
			return {
				ref,
				origin,
				th0,
				sym: `ph${G.gears[0].id}`
			};
		}
		this.coord(`ms${refDisk.id}`, "\\psi", gearLabel(refDisk.id), "angle", 0);
		return {
			ref,
			origin,
			th0,
			sym: `ms${refDisk.id}`
		};
	}
	/** A joint's place (u, v) in a group's frame, from the drawing. */
	groupOffset(f, pid) {
		if (pid === f.origin.id) return [Poly.zero, Poly.zero];
		if (f.ref && pid === f.ref.b) return [this.par.linkLen.get(f.ref.id), Poly.zero];
		const p = this.top.pointById.get(pid);
		const [dx, dy] = [p.x - f.origin.x, p.y - f.origin.y];
		const [c, s] = [Math.cos(f.th0), Math.sin(f.th0)];
		const lab = pointLabel(pid);
		return [this.par.constant(`gu${pid}`, `u_{${lab}}`, c * dx + s * dy, "m"), this.par.constant(`gv${pid}`, `v_{${lab}}`, -s * dx + c * dy, "m")];
	}
	/**
	* Places a whole group of joined bodies from one of its joints that is already placed: one
	* rotation coordinate (its first bar's angle, or its first gear's φ; none if it holds a locked
	* gear), and every joint at r_origin + Rot(θ)(u, v) with (u, v) from the drawing.
	*/
	placeGroup(gi, fromPid) {
		this.groupPlaced.add(gi);
		const G = this.groups.list[gi];
		const f = this.groupFrame(G);
		const [cos, sin] = f.sym ? cosSin(f.sym) : [Poly.const(Math.cos(f.th0)), Poly.const(Math.sin(f.th0))];
		const [fx, fy] = this.positions.get(fromPid);
		const [fu, fv] = rotate(cos, sin, this.groupOffset(f, fromPid));
		const [ox, oy] = [fx.sub(fu), fy.sub(fv)];
		const name = `the joined ${[
			...G.bars.map((l) => `bar ${linkLabel(l.id)}`),
			...G.gears.map((g) => `g${gearLabel(g.id)}`),
			...G.housings.map((g) => `motor M${gearLabel(g.id)}`)
		].join(", ")}`;
		for (const pid of G.joints) {
			if (pid === fromPid) continue;
			const [du, dv] = rotate(cos, sin, this.groupOffset(f, pid));
			this.reach(pid, [ox.add(du), oy.add(dv)], name);
		}
		this.turnWithGroup(G, f);
	}
	/** A group's other bars turn at its angle plus a constant; its gears and housings with it. */
	turnWithGroup(G, f) {
		for (const l of G.bars) {
			this.visitedLink.add(l.id);
			if (l === f.ref) continue;
			const [a, b] = [this.top.pointById.get(l.a), this.top.pointById.get(l.b)];
			this.groupBar.set(l.id, {
				sym: f.sym,
				off: Math.atan2(b.y - a.y, b.x - a.x) - (f.sym ? f.th0 : 0)
			});
		}
		const turn = f.sym ? f.ref ? Poly.sym(f.sym).sub(Poly.const(f.th0)) : Poly.sym(f.sym) : Poly.zero;
		for (const g of G.gears) {
			this.gearAngle.set(g.id, turn);
			this.gearSym.set(g.id, f.sym);
		}
		for (const g of G.housings) {
			this.housingAngle.set(g.id, turn);
			this.housingSym.set(g.id, f.sym);
		}
	}
	/** A motor housing on its own: mounted on the ground (no coordinate), or free to turn by ψ. */
	placeHousing(gr) {
		if (gr.motor.mounted !== false) {
			this.housingAngle.set(gr.id, Poly.zero);
			this.housingSym.set(gr.id, null);
			return;
		}
		this.housingAngle.set(gr.id, this.coord(`ms${gr.id}`, "\\psi", gearLabel(gr.id), "angle", 0));
		this.housingSym.set(gr.id, `ms${gr.id}`);
	}
	/** Whether an expression changes with the coordinates. */
	movable(e) {
		return this.coords.some((c) => e.dependsOn(c.sym));
	}
	/** r_b − r_a of a bar. */
	relative(l) {
		const [ax, ay] = this.positions.get(l.a);
		const [bx, by] = this.positions.get(l.b);
		return [bx.sub(ax), by.sub(ay)];
	}
	/** The coordinates' and parameters' values as drawn. */
	initialEnv() {
		const env = {};
		for (const c of this.coords) env[c.sym] = c.initial;
		for (const p of this.par.list) env[p.sym] = p.value;
		return env;
	}
	/** The absolute angle of a bar (direction a → b) as an expression in the coordinates. */
	angleOf(l) {
		const known = this.barAngle.get(l.id);
		if (known) return Poly.sym(known);
		const inGroup = this.groupBar.get(l.id);
		if (inGroup) return inGroup.sym ? Poly.sym(inGroup.sym).add(Poly.const(inGroup.off)) : Poly.const(inGroup.off);
		const [dx, dy] = this.relative(l);
		if (!this.movable(dx) && !this.movable(dy)) return Poly.zero;
		return this.explicitAngle(l, dx, dy);
	}
	/** A loop-closing bar's angle made explicit, replacing |Δr| = L by Δr = L(cos θ, sin θ). */
	explicitAngle(l, dx, dy) {
		const [a, b] = [this.top.pointById.get(l.a), this.top.pointById.get(l.b)];
		const th = `th${l.id}`;
		const thP = this.coord(th, "\\theta", linkLabel(l.id), "angle", Math.atan2(b.y - a.y, b.x - a.x));
		this.barAngle.set(l.id, th);
		const L = this.par.linkLen.get(l.id);
		const idx = this.constraints.findIndex((c) => c.loop?.bar === l.id);
		const why = `bar ${linkLabel(l.id)} closes a loop; its angle θ_${linkLabel(l.id)} is explicit because a gear uses it`;
		const xy = [{
			phi: dx.sub(L.mul(Poly.cos([[th, 1]]))),
			reason: `${why} (x)`
		}, {
			phi: dy.sub(L.mul(Poly.sin([[th, 1]]))),
			reason: `${why} (y)`
		}];
		if (idx < 0) this.constraints.push(...xy);
		else this.constraints.splice(idx, 1, ...xy);
		return thP;
	}
	/** A body's angle (and its coordinate symbol, null if it cannot turn) and reference point; null if it is not placed. */
	bodyFrame(ref) {
		if (ref.kind === "link") {
			const l = this.top.links.find((x) => x.id === ref.id);
			return l ? this.barFrame(l) : null;
		}
		const gr = this.top.gearById.get(ref.id);
		const [angles, syms] = ref.kind === "motor" ? [this.housingAngle, this.housingSym] : [this.gearAngle, this.gearSym];
		if (!gr || !angles.has(gr.id)) return null;
		return this.turning(syms.get(gr.id) ?? null, gr.center);
	}
	turning(sym, at) {
		return {
			angle: sym ? Poly.sym(sym) : Poly.zero,
			sym,
			at: this.positions.get(at)
		};
	}
	barFrame(l) {
		const inGroup = this.groupBar.get(l.id);
		if (inGroup) return this.turning(inGroup.sym, l.a);
		return {
			angle: this.angleOf(l),
			sym: this.barAngle.get(l.id) ?? null,
			at: this.positions.get(l.a)
		};
	}
};
// src/mechanics/derive/Couplings.ts
/**
* The constraints added once every joint is placed: gears in mesh, gears on racks, joints pinned to
* or sliding on a body; and the slider end stops' travel. (Joined bodies need none: each join makes
* a group, placed as one rigid body; see Groups.)
*
* @module
*/
/** "Gear g1 …" from "gear g1 …". */
var capital$1 = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
var Couplings = class {
	top;
	par;
	place;
	warnings;
	meshParts = [];
	/** Joints attached to a body, with their description (for the warning if all its constraints are dropped). */
	attachNames = /* @__PURE__ */ new Map();
	constructor(top, par, place, warnings) {
		this.top = top;
		this.par = par;
		this.place = place;
		this.warnings = warnings;
	}
	get constraints() {
		return this.place.constraints;
	}
	/** The blades' spin φ of each propeller placed, about its axis in the plane, unless braked; by gear id. */
	propellerSpins() {
		const spins = /* @__PURE__ */ new Map();
		for (const gr of this.top.gears) if (gr.propeller && this.place.gearAngle.has(gr.id) && !gr.locked) {
			spins.set(gr.id, `sp${gr.id}`);
			this.place.coord(`sp${gr.id}`, "\\varphi", `P${gearLabel(gr.id)}`, "angle", 0);
		}
		return spins;
	}
	meshGears() {
		for (const mesh of this.top.design.meshes ?? []) {
			const [ga, gb] = [this.top.gearById.get(mesh.a), this.top.gearById.get(mesh.b)];
			if (ga && gb && ga !== gb && this.place.gearAngle.has(ga.id) && this.place.gearAngle.has(gb.id)) this.meshGear(mesh, ga, gb);
		}
	}
	meshGear(mesh, ga, gb) {
		const lab = `${gearLabel(mesh.a)}–${gearLabel(mesh.b)}`;
		if (ga.wheel || gb.wheel) {
			this.warnings.push(`Gears ${lab}: a wheel has no teeth, so it cannot mesh; the mesh was ignored.`);
			return;
		}
		const tc = this.centreLine(ga, gb);
		if (!tc) {
			this.warnings.push(`Gears ${lab}: their centres can move apart, so they would not stay in mesh. Join the centres with a bar; the mesh was ignored.`);
			return;
		}
		const [Na, Nb] = [this.par.gearTeeth.get(ga.id), this.par.gearTeeth.get(gb.id)];
		const [ta, tb] = [this.place.gearAngle.get(ga.id), this.place.gearAngle.get(gb.id)];
		const expr = Na.mul(ta.sub(tc)).add(Nb.mul(tb.sub(tc)));
		const C = this.par.param(`Cm${mesh.id}`, `C_{${gearLabel(mesh.a)}${gearLabel(mesh.b)}}`, expr.evaluate(this.place.initialEnv()), "rad");
		this.constraints.push({
			phi: expr.sub(C),
			reason: `gears ${lab} mesh (${ga.teeth} : ${gb.teeth} teeth)`,
			gear: {
				Na,
				Nb,
				ta,
				tb,
				tc,
				C
			}
		});
		this.meshParts.push({
			id: mesh.id,
			kind: "gear",
			a: ga.id,
			b: gb.id,
			v: this.par.gearRadius.get(ga.id).mul(ta.sub(tc))
		});
	}
	/**
	* θ_c, the direction of the line of centres, which must keep its length for the gears to stay
	* in mesh: constant, a carrier bar's angle, or a common gear's; null if the centres can part.
	*/
	centreLine(ga, gb) {
		const [rax, ray] = this.place.positions.get(ga.center);
		const [rbx, rby] = this.place.positions.get(gb.center);
		if (!this.place.movable(rbx.sub(rax)) && !this.place.movable(rby.sub(ray))) return Poly.zero;
		const ends = (l) => l.a === ga.center && l.b === gb.center || l.a === gb.center && l.b === ga.center;
		const carrier = this.top.links.find(ends);
		if (carrier) return this.place.angleOf(carrier);
		const common = [...this.top.gearJoints].find(([, ids]) => ids.includes(ga.center) && ids.includes(gb.center));
		return common ? this.place.gearAngle.get(common[0]) : null;
	}
	meshRacks() {
		for (const rm of this.top.design.rackMeshes ?? []) {
			const gr = this.top.gearById.get(rm.gear);
			const rack = this.top.links.find((l) => l.id === rm.rack && l.rack);
			if (gr && rack && this.place.gearAngle.has(gr.id)) this.meshRack(rm, gr, rack);
		}
	}
	meshRack(rm, gr, rack) {
		const [gl, rl] = [gearLabel(gr.id), linkLabel(rack.id)];
		if (gr.wheel) {
			this.warnings.push(`Wheel w${gl} has no teeth, so it cannot mesh with rack ${rl}; the mesh was ignored.`);
			return;
		}
		const lab = `gear g${gl} and rack ${rl}`;
		const { th, e: [ex, ey] } = this.rackDirection(rack);
		const [ax, ay] = this.place.positions.get(rack.a);
		const [cx, cy] = this.place.positions.get(gr.center);
		const [rx, ry] = [cx.sub(ax), cy.sub(ay)];
		const xi = rx.mul(ex).add(ry.mul(ey));
		const h = ry.mul(ex).sub(rx.mul(ey));
		const h0 = h.evaluate(this.place.initialEnv());
		if (Math.abs(h0) < 1e-9) {
			this.warnings.push(`${capital$1(lab)}: the gear centre lies on the rack's pitch line, so they cannot mesh. The mesh was ignored.`);
			return;
		}
		const side = h0 > 0 ? 1 : -1;
		const R = this.par.gearRadius.get(gr.id);
		if (this.place.movable(h)) {
			const target = Math.abs(Math.abs(h0) - gr.radius) < 1e-6 ? R.scale(side) : this.par.param(`hr${rm.id}`, `h_{${gl},${rl}}`, h0, "m");
			this.constraints.push({
				phi: h.sub(target),
				reason: `${lab}: the gear centre keeps its distance from the rack's pitch line`,
				rackDistance: true,
				rackMesh: rm.id
			});
		}
		const rel = this.place.gearAngle.get(gr.id).sub(th);
		const sR = R.scale(side);
		const expr = xi.add(sR.mul(rel));
		const C = this.par.param(`Cr${rm.id}`, `C_{${gl},${rl}}`, expr.evaluate(this.place.initialEnv()), "m");
		this.constraints.push({
			phi: expr.sub(C),
			reason: `${lab} mesh: the pitch circle rolls along the rack without slipping`,
			rack: {
				xi,
				sR,
				rel,
				C
			}
		});
		this.meshParts.push({
			id: rm.id,
			kind: "rack",
			a: gr.id,
			b: rack.id,
			v: R.mul(rel)
		});
	}
	/** A rack's direction e and angle θ_rack (zero when the rack cannot turn: it is then absorbed in C). */
	rackDirection(rack) {
		const [dx, dy] = this.place.relative(rack);
		if (!this.place.movable(dx) && !this.place.movable(dy)) {
			const [a, b] = [this.top.pointById.get(rack.a), this.top.pointById.get(rack.b)];
			const L0 = Math.hypot(b.x - a.x, b.y - a.y);
			return {
				th: Poly.zero,
				e: [Poly.const((b.x - a.x) / L0), Poly.const((b.y - a.y) / L0)]
			};
		}
		const th = this.place.angleOf(rack);
		const inGroup = this.place.groupBar.get(rack.id);
		const sym = this.place.barAngle.get(rack.id) ?? inGroup?.sym ?? null;
		const off = inGroup?.off ?? 0;
		const [c, sn] = cosSin(sym);
		return {
			th,
			e: [c.scale(Math.cos(off)).sub(sn.scale(Math.sin(off))), sn.scale(Math.cos(off)).add(c.scale(Math.sin(off)))]
		};
	}
	attachJoints() {
		for (const p of this.top.active) {
			const rail = railOf(p);
			const ref = p.pin ?? (rail?.on ? rail.on : null);
			const B = ref && this.place.positions.has(p.id) ? this.place.bodyFrame(ref) : null;
			if (B) this.attach(p, bodyName(this.top.design, ref), B);
		}
	}
	attach(p, body, B) {
		const lab = `joint ${pointLabel(p.id)}`;
		const [px, py] = this.place.positions.get(p.id);
		const d = [px.sub(B.at[0]), py.sub(B.at[1])];
		const moving = (p.pin ? this.pinned(p, lab, body, B, d) : this.onRail(p, lab, body, B, d)).filter(([phi]) => this.place.movable(phi));
		if (!moving.length) this.warnings.push(`${capital$1(lab)} and ${body} cannot move, so the constraint has no effect.`);
		for (const [phi, reason] of moving) this.constraints.push({
			phi,
			reason,
			attached: p.id
		});
	}
	/** A joint pinned to a body keeps its drawn place in the body's frame: r_P − r_A = Rot(θ)(u, v). */
	pinned(p, lab, body, B, [dx, dy]) {
		this.attachNames.set(p.id, `${lab} is pinned to ${body}`);
		const [cos, sin] = cosSin(B.sym);
		const [c0, s0, dx0, dy0] = [
			cos,
			sin,
			dx,
			dy
		].map((e) => e.evaluate(this.place.initialEnv()));
		const u = this.par.constant(`pu${p.id}`, `u_{${pointLabel(p.id)}}`, c0 * dx0 + s0 * dy0, "m");
		const v = this.par.constant(`pv${p.id}`, `v_{${pointLabel(p.id)}}`, -s0 * dx0 + c0 * dy0, "m");
		return [[dx.sub(u.mul(cos)).add(v.mul(sin)), `${lab} is pinned to ${body} (x)`], [dy.sub(u.mul(sin)).sub(v.mul(cos)), `${lab} is pinned to ${body} (y)`]];
	}
	/** A joint on a rail fixed to a body stays on that line as the body turns: (r_P − r_A) · n(θ) = d. */
	onRail(p, lab, body, B, [dx, dy]) {
		const rail = railOf(p);
		if (!rail) return [];
		this.attachNames.set(p.id, `${lab} slides on ${body}`);
		const env = this.place.initialEnv();
		const [cos, sin] = cosSin(B.sym);
		const a = rail.angle * Math.PI / 180;
		const th0 = B.angle.evaluate(env);
		const [n0x, n0y] = [-Math.sin(a), Math.cos(a)];
		const [rc, rs] = [Math.cos(th0), Math.sin(th0)];
		const nx = cos.scale(rc * n0x + rs * n0y).sub(sin.scale(-rs * n0x + rc * n0y));
		const ny = sin.scale(rc * n0x + rs * n0y).add(cos.scale(-rs * n0x + rc * n0y));
		const along = dx.mul(nx).add(dy.mul(ny));
		const d = this.par.constant(`pd${p.id}`, `d_{${pointLabel(p.id)}}`, along.evaluate(env), "m");
		return [[along.sub(d), `${lab} slides on a rail on ${body}`]];
	}
	/**
	* Each slider with a range: its travel s = (r_P − r_A) · t(θ) − s₀ along the rail, t the rail's
	* direction turning with the body (fixed for a ground rail, r_A then the drawn position), zero
	* where it was drawn; with its gradient.
	*/
	sliderStops(qs) {
		const stops = [];
		for (const p of this.top.active) {
			const range = p.slide?.range;
			if (!railOf(p) || !range || range.min === null && range.max === null || !this.place.positions.has(p.id)) continue;
			const travel = this.travel(p);
			if (!travel || !qs.some((q) => travel.dependsOn(q))) continue;
			const s = trigSimplify(travel);
			stops.push({
				joint: p.id,
				s,
				grad: qs.map((q) => trigSimplify(s.diff(q))),
				min: range.min,
				max: range.max,
				restitution: range.restitution
			});
		}
		return stops;
	}
	/** A slider's travel along its rail from where it was drawn; null if the body its rail is on is not placed. */
	travel(p) {
		const rail = railOf(p);
		const a = rail.angle * Math.PI / 180;
		const [px, py] = this.place.positions.get(p.id);
		if (!rail.on) return px.sub(this.par.anchorX(p)).scale(Math.cos(a)).add(py.sub(this.par.anchorY(p)).scale(Math.sin(a)));
		const B = this.place.bodyFrame(rail.on);
		if (!B) return null;
		const env0 = this.place.initialEnv();
		const [cos, sin] = cosSin(B.sym);
		const th0 = B.angle.evaluate(env0);
		const [mx, my] = [Math.cos(th0) * Math.cos(a) + Math.sin(th0) * Math.sin(a), -Math.sin(th0) * Math.cos(a) + Math.cos(th0) * Math.sin(a)];
		const [tx, ty] = [cos.scale(mx).sub(sin.scale(my)), sin.scale(mx).add(cos.scale(my))];
		const s = px.sub(B.at[0]).mul(tx).add(py.sub(B.at[1]).mul(ty));
		return s.sub(Poly.const(s.evaluate(env0)));
	}
};
// src/mechanics/derive/Equations.ts
/**
* From the placed mechanism to its equations of motion: the kinetic and potential energies body by
* body, the springs, Lagrange's equations in mass-matrix form, the motors' generalized forces, and
* the constraints kept (independent ones) with their Jacobian Φ_q and γ. Generators: they yield
* their progress (0 → 1) between pieces of work.
*
* @module
*/
var dot = (u, v) => u[0].mul(v[0]).add(u[1].mul(v[1]));
var capital = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
var Equations = class {
	top;
	par;
	place;
	spins;
	warnings;
	T = Poly.zero;
	V = Poly.zero;
	springs = [];
	M = [];
	f = [];
	motors = [];
	phiQ = [];
	gamma = [];
	/** The constraints kept: those that move, the optional ones only if independent of the rest. */
	kept = [];
	qs;
	qds;
	constructor(top, par, place, spins, warnings) {
		this.top = top;
		this.par = par;
		this.place = place;
		this.spins = spins;
		this.warnings = warnings;
		this.qs = place.coords.map((c) => c.sym);
		this.qds = place.coords.map((c) => c.vel);
	}
	velocity([x, y]) {
		return [timeDerivative(x, this.qs, this.qds), timeDerivative(y, this.qs, this.qds)];
	}
	rate(angle) {
		return timeDerivative(angle, this.qs, this.qds);
	}
	dependsOnQ(e) {
		return this.qs.some((q) => e.dependsOn(q));
	}
	/** T and V, body by body. */
	*energies() {
		yield .05;
		const { links, gears } = this.top;
		const bodies = links.length + gears.length + this.par.pointMass.size;
		let done = 0;
		const bodyDone = () => .05 + .2 * ++done / bodies;
		for (const l of links) {
			yield bodyDone();
			this.bar(l);
		}
		for (const gr of gears) {
			yield bodyDone();
			if (this.place.gearAngle.has(gr.id)) this.gear(gr);
		}
		for (const gr of gears) if (gr.motor && this.place.housingAngle.has(gr.id)) this.housing(gr);
		for (const [pid, m] of this.par.pointMass) {
			yield bodyDone();
			this.particle(pid, m);
		}
		this.T = trigSimplify(this.T);
		yield .3;
		this.V = Poly.fromTerms([...trigSimplify(this.V).terms.values()].filter((t) => this.dependsOnQ(Poly.fromTerms([t]))));
	}
	/** A uniform bar: T = m/6 (v_a·v_a + v_a·v_b + v_b·v_b), its weight at its middle. */
	bar(l) {
		const [ra, rb] = [this.place.positions.get(l.a), this.place.positions.get(l.b)];
		const [va, vb] = [this.velocity(ra), this.velocity(rb)];
		const m = this.par.linkMass.get(l.id);
		const g = this.par.g;
		this.T = this.T.add(m.scale(1 / 6).mul(dot(va, va).add(dot(va, vb)).add(dot(vb, vb))));
		if (g) this.V = this.V.add(m.mul(g).scale(.5).mul(ra[1].add(rb[1])));
	}
	/** m g y of a mass at height y, if there is gravity. */
	weigh(m, y) {
		if (this.par.g) this.V = this.V.add(m.mul(this.par.g).mul(y));
	}
	/** A gear: ½ m v_c², and ½ I φ̇² with I = ½ m R² (a propeller: its 3D body's), and its weight. */
	gear(gr) {
		const rc = this.place.positions.get(gr.center);
		const vc = this.velocity(rc);
		const m = this.par.gearMass.get(gr.id);
		const R = this.par.gearRadius.get(gr.id);
		this.T = this.T.add(m.scale(.5).mul(dot(vc, vc)));
		if (gr.propeller) this.propeller(gr, rc, vc);
		else if (!gr.locked) {
			const w = this.rate(this.place.gearAngle.get(gr.id));
			this.T = this.T.add(m.mul(R).mul(R).mul(w).mul(w).scale(.25));
		}
		this.weigh(m, rc[1]);
	}
	/** A propeller, a 3D rigid body in the plane: ½ (I₁ φ̇² + I₂ θ̇² sin² φ + I₃ θ̇² cos² φ), its motor riding on the hub. */
	propeller(gr, rc, vc) {
		const lab = gearLabel(gr.id);
		const { I1, I2, I3 } = propellerInertia(gr);
		const w = this.rate(this.place.gearAngle.get(gr.id));
		const sp = this.spins.get(gr.id);
		if (sp) this.T = this.T.add(this.par.param(`Ia${gr.id}`, `I_{1,\\mathrm{P}${lab}}`, I1, "kg·m²").mul(Poly.sym(`${sp}_d`)).mul(Poly.sym(`${sp}_d`)).scale(.5));
		if (!w.isZero()) this.T = this.T.add(this.yawInertia(gr, I2, I3, sp).mul(w).mul(w).scale(.5));
		if (gr.motor) {
			const mm = this.par.param(`mm${gr.id}`, `m_{\\mathrm{M}${lab}}`, Math.max(gr.motor.mass ?? .5, 1e-6), "kg");
			this.T = this.T.add(mm.scale(.5).mul(dot(vc, vc)));
			this.weigh(mm, rc[1]);
		}
	}
	/** The propeller's moment about the axis out of the plane: I₃ for three or more blades (or blades that do not spin), else I₂ sin² φ + I₃ cos² φ. */
	yawInertia(gr, I2, I3, sp) {
		const lab = gearLabel(gr.id);
		const i3 = () => this.par.param(`Ic${gr.id}`, `I_{3,\\mathrm{P}${lab}}`, I3, "kg·m²");
		if (Math.abs(I2 - I3) < 1e-15 * Math.max(I3, 1e-300) || !sp) return i3();
		const [sn, cs] = [Poly.sin([[sp, 1]]), Poly.cos([[sp, 1]])];
		return this.par.param(`Ib${gr.id}`, `I_{2,\\mathrm{P}${lab}}`, I2, "kg·m²").mul(sn).mul(sn).add(i3().mul(cs).mul(cs));
	}
	/** A motor housing: ½ m v² of the axle, ½ I ψ̇² of its turn, and its weight. */
	housing(gr) {
		const rc = this.place.positions.get(gr.center);
		const vc = this.velocity(rc);
		const m = this.par.housingMass.get(gr.id);
		this.T = this.T.add(m.scale(.5).mul(dot(vc, vc)));
		const w = this.rate(this.place.housingAngle.get(gr.id));
		if (!w.isZero()) this.T = this.T.add(this.par.housingInertia.get(gr.id).mul(w).mul(w).scale(.5));
		this.weigh(m, rc[1]);
	}
	particle(pid, m) {
		const r = this.place.positions.get(pid);
		const v = this.velocity(r);
		this.T = this.T.add(m.scale(.5).mul(dot(v, v)));
		this.weigh(m, r[1]);
	}
	/** Each spring's ℓ² = D and ½ ∂D/∂q (its force is worked out numerically from them). */
	*springTerms() {
		const springs = this.top.springs;
		for (const [si, s] of springs.entries()) {
			yield .3 + .05 * si / springs.length;
			const lab = springLabel(s.id);
			const [k, rest] = [`k${s.id}`, `l0${s.id}`];
			this.par.param(k, `k_{${lab}}`, Math.max(s.k, 0), "N/m");
			this.par.param(rest, `\\ell_{0,${lab}}`, Math.max(s.rest, 0), "m");
			const [ax, ay] = this.place.positions.get(s.a);
			const [bx, by] = this.place.positions.get(s.b);
			const [dx, dy] = [bx.sub(ax), by.sub(ay)];
			const D = trigSimplify(dx.mul(dx).add(dy.mul(dy)));
			if (!this.dependsOnQ(D)) {
				this.warnings.push(`Spring k${lab} joins two joints that cannot move relative to each other, so it has no effect.`);
				continue;
			}
			const grad = this.qs.map((q) => trigSimplify(D.diff(q).scale(.5)));
			this.springs.push({
				id: s.id,
				k,
				rest,
				kLatex: `k_{${lab}}`,
				lLatex: `\\ell_{${lab}}`,
				restLatex: `\\ell_{0,${lab}}`,
				dx,
				dy,
				D,
				grad,
				tensionOnly: !!s.tensionOnly
			});
		}
	}
	/** M = ∂²L/∂q̇², f = ∂L/∂q − (∂²L/∂q̇∂q) q̇. */
	*lagrange() {
		const { qs, qds } = this;
		const L = this.T.sub(this.V);
		const n = qs.length;
		const p = qds.map((qd) => L.diff(qd));
		for (let i = 0; i < n; i++) {
			yield .35 + .5 * i / n;
			this.M.push(qds.map((qd) => trigSimplify(p[i].diff(qd))));
			let fi = L.diff(qs[i]);
			for (let j = 0; j < n; j++) if (p[i].dependsOn(qs[j])) fi = fi.sub(p[i].diff(qs[j]).mul(Poly.sym(qds[j])));
			this.f.push(trigSimplify(fi));
		}
	}
	/** τ on the gear, −τ on the housing: Q = (τ − b ρ̇) ∂ρ/∂q with ρ = φ − ψ, the gear's turn in the housing. */
	addMotors() {
		for (const gr of this.top.gears) {
			if (!gr.motor || !this.place.gearAngle.has(gr.id) || !gr.propeller && !this.place.housingAngle.has(gr.id)) continue;
			const rel = this.motorTurn(gr);
			const terms = this.qs.map((q, i) => ({
				coord: i,
				k: rel.diff(q).constantValue() ?? 0
			})).filter((t) => t.k !== 0);
			if (!terms.length) this.warnings.push(this.stuckMotor(gr));
			else this.addMotor(gr, rel, terms);
		}
	}
	/** ρ, what the motor turns: a propeller's motor spins its blades relative to the hub it is part of (ρ = φ_spin). */
	motorTurn(gr) {
		if (!gr.propeller) return this.place.gearAngle.get(gr.id).sub(this.place.housingAngle.get(gr.id));
		const sp = this.spins.get(gr.id);
		return sp ? Poly.sym(sp) : Poly.zero;
	}
	stuckMotor(gr) {
		const lab = gearLabel(gr.id);
		if (gr.propeller) return `Propeller P${lab} is braked, so its motor cannot spin it.`;
		if (gr.locked) return `Gear g${lab} is locked, so its motor cannot turn it.`;
		return `Motor M${lab} cannot turn gear g${lab}: the gear and the motor's housing are held together.`;
	}
	addMotor(gr, rel, terms) {
		const motor = gr.motor;
		const lab = gearLabel(gr.id);
		const chipDriven = (this.top.design.wires ?? []).some((w) => w.to.kind === "motor" && w.to.gear === gr.id);
		let torque = this.par.param(`tau${gr.id}`, `\\tau_{\\mathrm{g}${lab}}`, motorTorque(motor, chipDriven), "N·m");
		let b = null;
		if (motor.noLoadRpm > 0) {
			b = `bm${gr.id}`;
			const full = motor.lever && !chipDriven ? Math.abs(motor.lever.scale) : Math.abs(motor.torque);
			const bp = this.par.param(b, `b_{\\mathrm{g}${lab}}`, full / (motor.noLoadRpm * 2 * Math.PI / 60), "N·m·s");
			torque = torque.sub(bp.mul(this.rate(rel)));
		}
		for (const { coord: i, k } of terms) this.f[i] = this.f[i].add(torque.scale(k));
		this.motors.push({
			id: gr.id,
			terms,
			tau: `tau${gr.id}`,
			b
		});
	}
	/**
	* The constraints kept: those that move (a still one is dropped, with a warning), and the
	* optional ones (a rack's distance, attachments, often enforced already) only if their
	* gradient at the start is independent of the others', since a redundant constraint would make
	* the equations singular. Then Φ_q and γ of each.
	*/
	*keepConstraints(attachNames) {
		const moving = this.movingConstraints();
		const independent = this.independence();
		const optional = (c) => !!c.rackDistance || c.attached !== void 0;
		for (const c of moving) if (!optional(c)) independent(c.phi);
		this.kept = moving.filter((c) => !optional(c) || independent(c.phi));
		const dropped = (id) => moving.some((c) => c.attached === id) && !this.kept.some((c) => c.attached === id);
		for (const [id, lab] of attachNames) if (dropped(id)) this.warnings.push(`${capital(lab)}, but it already moves that way, so the constraint was dropped.`);
		for (const [k, c] of this.kept.entries()) {
			yield .85 + .15 * k / this.kept.length;
			this.addRow(c);
		}
	}
	movingConstraints() {
		const moving = [];
		for (const c of this.place.constraints) {
			const phi = trigSimplify(c.phi);
			if (this.dependsOnQ(phi)) moving.push({
				...c,
				phi
			});
			else if (!this.top.links.find((l) => l.id === c.loop?.bar)?.rack) this.warnings.push(`${c.reason}: it cannot move, so the constraint was dropped`);
		}
		return moving;
	}
	/** A test of whether a constraint's gradient at the start is independent of those passed before (Gram–Schmidt). */
	independence() {
		const env0 = this.place.initialEnv();
		const basis = [];
		return (phi) => {
			const r = this.qs.map((q) => phi.diff(q).evaluate(env0));
			const norm0 = Math.hypot(...r);
			if (norm0 < 1e-12) return false;
			for (const b of basis) {
				const d = r.reduce((s, x, i) => s + x * b[i], 0);
				for (let i = 0; i < r.length; i++) r[i] -= d * b[i];
			}
			const norm = Math.hypot(...r);
			if (norm < 1e-8 * norm0) return false;
			basis.push(r.map((x) => x / norm));
			return true;
		};
	}
	/** Φ_q's row and γ = −(Φ_q q̇)_q q̇ of a constraint. */
	addRow(c) {
		const row = this.qs.map((q) => trigSimplify(c.phi.diff(q)));
		let phiDot = Poly.zero;
		row.forEach((d, j) => phiDot = phiDot.add(d.mul(Poly.sym(this.qds[j]))));
		this.phiQ.push(row);
		this.gamma.push(trigSimplify(timeDerivative(phiDot, this.qs, this.qds).scale(-1)));
	}
};
// src/mechanics/UnionFind.ts
/**
* Disjoint sets of keys (union–find with path compression): which keys have been joined,
* directly or through others. Joined bodies are found this way when deriving and drawing.
*
* @module
*/
var UnionFind = class {
	parent = /* @__PURE__ */ new Map();
	/** The root of k's set (k itself if it was never joined). */
	find(k) {
		const p = this.parent.get(k) ?? k;
		if (p === k) return k;
		const root = this.find(p);
		this.parent.set(k, root);
		return root;
	}
	/** Joins a's set to b's. */
	union(a, b) {
		this.parent.set(this.find(a), this.find(b));
	}
	/** Whether a and b are in one set. */
	same(a, b) {
		return this.find(a) === this.find(b);
	}
};
// src/mechanics/derive/Groups.ts
/**
* Bodies joined into one (bars, gears, motor housings, joined directly or through others): each
* group is placed as a single rigid body.
*
* @module
*/
var bodyKey = (r) => `${r.kind}:${r.id}`;
var Groups = class {
	top;
	list = [];
	/** Group index of a bar, gear or housing in a group, by bodyKey. */
	groupOfBody = /* @__PURE__ */ new Map();
	/** The groups each joint is on. */
	groupsAt = /* @__PURE__ */ new Map();
	sets = new UnionFind();
	constructor(top) {
		this.top = top;
		for (const j of top.joins) if (!sameBody(j.a, j.b) && top.exists(j.a) && top.exists(j.b)) this.sets.union(bodyKey(j.a), bodyKey(j.b));
		for (const list of this.members().values()) if (list.length >= 2) this.add(list);
		this.list.forEach((g, gi) => g.joints.forEach((pid) => this.groupsAt.set(pid, [...this.groupsAt.get(pid) ?? [], gi])));
	}
	/** The joined bodies, each once, by their set's root. */
	members() {
		const members = /* @__PURE__ */ new Map();
		for (const r of this.top.joins.flatMap((j) => [j.a, j.b]).filter((r) => this.top.exists(r))) {
			const root = this.sets.find(bodyKey(r));
			const list = members.get(root) ?? [];
			if (!list.some((x) => sameBody(x, r))) list.push(r);
			members.set(root, list);
		}
		return members;
	}
	add(list) {
		const { linkById, gearById, gearJoints } = this.top;
		const of = (kind) => list.filter((r) => r.kind === kind);
		const bars = of("link").map((r) => linkById.get(r.id));
		const gears = of("gear").map((r) => gearById.get(r.id));
		const housings = of("motor").map((r) => gearById.get(r.id));
		const joints = [.../* @__PURE__ */ new Set([
			...bars.flatMap((l) => [l.a, l.b]),
			...gears.flatMap((g) => gearJoints.get(g.id)),
			...housings.map((g) => g.center)
		])];
		for (const r of list) this.groupOfBody.set(bodyKey(r), this.list.length);
		this.list.push({
			bars,
			gears,
			housings,
			joints
		});
	}
};
// src/mechanics/derive/Parameters.ts
/**
* The derivation's parameters: every mass, length, radius and constant of the mechanism as a
* symbol with its value, defined once each, in the order the equations meet them.
*
* @module
*/
var Parameters = class {
	top;
	list = [];
	linkMass = /* @__PURE__ */ new Map();
	linkLen = /* @__PURE__ */ new Map();
	pointMass = /* @__PURE__ */ new Map();
	gearMass = /* @__PURE__ */ new Map();
	gearRadius = /* @__PURE__ */ new Map();
	gearTeeth = /* @__PURE__ */ new Map();
	/** Motor housings' mass and moment of inertia (a disk of the housing's radius), by gear id. */
	housingMass = /* @__PURE__ */ new Map();
	housingInertia = /* @__PURE__ */ new Map();
	/** Gravity, or null when it is off. */
	g;
	constructor(top, gravity) {
		this.top = top;
		for (const l of top.links) {
			const [a, b] = [top.pointById.get(l.a), top.pointById.get(l.b)];
			const lab = linkLabel(l.id);
			this.linkMass.set(l.id, this.param(`m${l.id}`, `m_{${lab}}`, Math.max(l.mass, 1e-6), "kg"));
			this.linkLen.set(l.id, this.param(`L${l.id}`, `L_{${lab}}`, Math.hypot(b.x - a.x, b.y - a.y), "m"));
		}
		for (const p of top.active) if (p.mass > 0) this.pointMass.set(p.id, this.param(`mp${p.id}`, `m_{${pointLabel(p.id)}}`, p.mass, "kg"));
		this.g = gravity !== 0 ? this.param("g", "g", gravity, "m/s²") : null;
		for (const gr of top.gears) {
			if (!gr.motor || gr.propeller) continue;
			const lab = gearLabel(gr.id);
			const m = Math.max(gr.motor.mass ?? .5, 1e-6);
			this.housingMass.set(gr.id, this.param(`mm${gr.id}`, `m_{\\mathrm{M}${lab}}`, m, "kg"));
			this.housingInertia.set(gr.id, this.param(`Im${gr.id}`, `I_{\\mathrm{M}${lab}}`, .5 * m * motorHousingRadius(gr) ** 2, "kg·m²"));
		}
		for (const gr of top.gears) {
			const lab = gearLabel(gr.id);
			this.gearMass.set(gr.id, this.param(`mg${gr.id}`, `m_{\\mathrm{g}${lab}}`, Math.max(gr.mass, 1e-6), "kg"));
			this.gearRadius.set(gr.id, this.param(`R${gr.id}`, `R_{${lab}}`, gr.radius, "m"));
			this.gearTeeth.set(gr.id, this.param(`N${gr.id}`, `N_{${lab}}`, gr.teeth, "teeth"));
		}
	}
	/** The parameter `sym` (defined the first time) as a symbol. */
	param(sym, latex, value, unit) {
		defineSymbol(sym, latex, "param");
		if (!this.list.some((q) => q.sym === sym)) this.list.push({
			sym,
			latex,
			value,
			unit
		});
		return Poly.sym(sym);
	}
	/** A constant of a join or attachment: zero when it is, else a parameter. */
	constant(sym, latex, value, unit) {
		return Math.abs(value) < 1e-12 ? Poly.zero : this.param(sym, latex, value, unit);
	}
	anchorX(p) {
		return this.param(`X${p.id}`, `X_{${pointLabel(p.id)}}`, p.x, "m");
	}
	anchorY(p) {
		return this.param(`Y${p.id}`, `Y_{${pointLabel(p.id)}}`, p.y, "m");
	}
	/** Offset (u, v) of a joint from its gear's centre, in the gear's frame at φ = 0. */
	pinOffset(gid, pid) {
		const c = this.top.pointById.get(this.top.gearById.get(gid).center);
		if (pid === c.id) return [Poly.zero, Poly.zero];
		const p = this.top.pointById.get(pid);
		const lab = pointLabel(pid);
		return [this.param(`u${pid}`, `u_{${lab}}`, p.x - c.x, "m"), this.param(`v${pid}`, `v_{${lab}}`, p.y - c.y, "m")];
	}
};
// src/mechanics/derive.ts
function deriveEquations(design, opts) {
	const steps = deriveSteps(design, opts);
	for (;;) {
		const r = steps.next();
		if (r.done) return r.value;
	}
}
/**
* The derivation as a generator: it yields its progress (0 → 1) between pieces of work, so the
* app can run it a slice at a time and show a progress bar, and returns the Derivation. Each step
* is a class of `derive/`: the parts (Topology), their parameters, the joined groups, the placing
* of every joint in the coordinates (Placement), the constraints added on top (Couplings), and the
* equations (Equations).
*/
function* deriveSteps(design, opts) {
	const warnings = [];
	const top = new Topology(design);
	const par = new Parameters(top, opts.gravity);
	const place = new Placement(top, par, new Groups(top), warnings);
	place.placeAll();
	const couplings = new Couplings(top, par, place, warnings);
	const spins = couplings.propellerSpins();
	couplings.meshGears();
	couplings.meshRacks();
	couplings.attachJoints();
	const qs = place.coords.map((c) => c.sym);
	const sliderStops = couplings.sliderStops(qs);
	const eq = new Equations(top, par, place, spins, warnings);
	yield* eq.energies();
	yield* eq.springTerms();
	yield* eq.lagrange();
	eq.addMotors();
	yield* eq.keepConstraints(couplings.attachNames);
	yield 1;
	const n = place.coords.length;
	if (n > 0 && eq.kept.length >= n) warnings.push("The mechanism has as many constraints as coordinates, so it may be locked.");
	return {
		...assemble(top, place, couplings, spins),
		params: par.list,
		T: eq.T,
		V: eq.V,
		M: eq.M,
		f: eq.f,
		constraints: eq.kept,
		springs: eq.springs,
		motors: eq.motors,
		sliderStops,
		phiQ: eq.phiQ,
		gamma: eq.gamma,
		warnings
	};
}
/** The coordinate a gear turns with, one for one (its own φ, or its group's angle); −1 if none. */
function gearCoordOf(place, gid) {
	const qs = place.coords.map((c) => c.sym);
	const a = place.gearAngle.get(gid);
	const deps = a ? qs.filter((q) => a.dependsOn(q)) : [];
	return deps.length === 1 && a.diff(deps[0]).constantValue() === 1 ? qs.indexOf(deps[0]) : -1;
}
/** What a joint touches, for joint friction: its bars, the gears it turns with, and whether it is held by the ground. */
function jointBodies(top, place, p) {
	const gears = top.gearsAt.get(p.id) ?? [];
	const onBar = (l) => l.a === p.id || l.b === p.id || p.pin?.kind === "link" && p.pin.id === l.id;
	return {
		id: p.id,
		bars: top.links.filter(onBar).map((l) => ({
			link: l.id,
			a: l.a,
			b: l.b
		})),
		gears: gears.filter((gid) => place.gearAngle.has(gid) && !top.hubFixed(top.gearById.get(gid))),
		ground: p.kind === "fixed" || groundRail(p) !== null || gears.some((gid) => top.hubFixed(top.gearById.get(gid))),
		rail: groundRail(p)
	};
}
/** The placed mechanism's part of the Derivation: coordinates, positions, gears, propellers, joints and meshes. */
function assemble(top, place, couplings, spins) {
	const { coords, gearAngle } = place;
	const qs = coords.map((c) => c.sym);
	const placed = top.gears.filter((gr) => gearAngle.has(gr.id));
	const spinIndex = (id) => spins.has(id) ? coords.findIndex((c) => c.sym === spins.get(id)) : -1;
	return {
		coords,
		positions: place.positions,
		gearAngles: [...gearAngle].map(([id, angle]) => ({
			id,
			angle
		})),
		motorAngles: [...place.housingAngle].map(([id, angle]) => ({
			id,
			angle
		})),
		propellers: placed.filter((gr) => gr.propeller).map((gr) => ({
			id: gr.id,
			center: gr.center,
			radius: gr.radius,
			angle0: gr.propeller.angle,
			spin: spinIndex(gr.id),
			aero: propellerAero(gr.propeller)
		})),
		gearCoords: [...gearAngle.keys()].map((id) => ({
			id,
			coord: gearCoordOf(place, id)
		})).filter((g) => g.coord >= 0),
		gearDisks: placed.filter((gr) => !gr.propeller).map((gr) => ({
			id: gr.id,
			center: gr.center,
			radius: gr.radius
		})),
		activePoints: top.active.map((pt) => pt.id),
		joints: top.active.map((p) => jointBodies(top, place, p)),
		meshes: couplings.meshParts.map(({ id, kind, a, b, v }) => ({
			id,
			kind,
			a,
			b,
			pitchGrad: qs.map((q) => v.diff(q))
		})),
		activeLinks: top.links.map((l) => l.id)
	};
}
// src/mechanics/linalg.ts
/**
* Solve A x = b in place by Gaussian elimination with partial pivoting.
* A is n×n row-major and is destroyed; the solution overwrites b.
* Returns false if the matrix is numerically singular.
*
* @module
*/
function solveInPlace(A, b, n) {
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
function pivot(A, n, k) {
	let piv = k;
	let max = Math.abs(A[k * n + k]);
	for (let i = k + 1; i < n; i++) {
		const v = Math.abs(A[i * n + k]);
		if (v > max) [max, piv] = [v, i];
	}
	return piv;
}
function swapRows(A, b, n, k, piv) {
	for (let j = 0; j < n; j++) [A[k * n + j], A[piv * n + j]] = [A[piv * n + j], A[k * n + j]];
	[b[k], b[piv]] = [b[piv], b[k]];
}
/** Clears column k below its pivot. */
function eliminateBelow(A, b, n, k) {
	const akk = A[k * n + k];
	for (let i = k + 1; i < n; i++) {
		const factor = A[i * n + k] / akk;
		if (factor === 0) continue;
		for (let j = k; j < n; j++) A[i * n + j] -= factor * A[k * n + j];
		b[i] -= factor * b[k];
	}
}
// src/mechanics/fracture.ts
/**
* Bars that break: where a bar's bending moment reaches a threshold it snaps, into rigid pieces
* that carry on with the motion they had.
*
*  - breakPoints: where along a bar it breaks, from its diagram: the place of largest |M| in
*    each stretch where |M| reaches the threshold (one bar may break in several places).
*  - breakBars: the design with those bars cut there. The first piece keeps the bar's id; each
*    cut makes two free joints, one at the end of each piece, where the cut was drawn. Joints
*    pinned onto the bar, rails on it and welds to it go with the piece they are on.
*  - transferState: the state of the cut mechanism that matches the old one, every joint where
*    it was, moving as it was (each piece moves on as part of the bar did), every gear, motor
*    housing and propeller turned as it was. Nothing jumps: the energy carries on unchanged.
*
* @module
*/
/** What a state is matched on: joint positions, gear turns, motor housing turns, propeller spins. */
function features(sys) {
	const der = sys.derivation;
	const pts = [...sys.pointIndex.entries()];
	const keys = [
		...pts.flatMap(([id]) => [`x${id}`, `y${id}`]),
		...sys.gearIds.map((id) => `g${id}`),
		...der.motorAngles.map((m) => `m${m.id}`),
		...der.propellers.filter((p) => p.spin >= 0).map((p) => `s${p.id}`)
	];
	const pos = new Float64Array(2 * sys.pointIndex.size);
	const ga = new Float64Array(sys.gearIds.length);
	const ma = new Float64Array(der.motorAngles.length);
	const spins = der.propellers.filter((p) => p.spin >= 0);
	return {
		keys,
		eval: (q, out) => {
			sys.positions(q, pos);
			let k = 0;
			for (const [, i] of pts) {
				out[k++] = pos[2 * i];
				out[k++] = pos[2 * i + 1];
			}
			sys.gearAngles(q, ga);
			for (let i = 0; i < ga.length; i++) out[k++] = ga[i];
			sys.motorAngles(q, ma);
			for (let i = 0; i < ma.length; i++) out[k++] = ma[i];
			for (const p of spins) out[k++] = q[p.spin];
		}
	};
}
/**
* The state of `next` (the cut mechanism) matching state q, q̇ of `prev`: positions by Gauss–Newton
* from a guess (same coordinates where they exist, a piece's angle that of its bar), then rates by
* least squares. The cut joints sit and move where their bar's points were.
*/
function transferState(prev, q, qd, next, cuts, pieces) {
	const fo = features(prev);
	const no = fo.keys.length;
	const [v0, vp, vm] = [
		new Float64Array(no),
		new Float64Array(no),
		new Float64Array(no)
	];
	fo.eval(q, v0);
	const speed = Math.sqrt(Array.from(qd).reduce((s, v) => s + v * v, 0));
	const h = 1e-6 / Math.max(1, speed);
	fo.eval(Array.from(q, (v, i) => v + h * qd[i]), vp);
	fo.eval(Array.from(q, (v, i) => v - h * qd[i]), vm);
	const target = new Map(fo.keys.map((k, i) => [k, [v0[i], (vp[i] - vm[i]) / (2 * h)]]));
	for (const c of cuts) for (const ax of ["x", "y"]) {
		const [a, b] = [target.get(`${ax}${c.a}`), target.get(`${ax}${c.b}`)];
		if (a && b) target.set(`${ax}${c.point}`, [a[0] + c.u * (b[0] - a[0]), a[1] + c.u * (b[1] - a[1])]);
	}
	const fn = features(next);
	const rows = fn.keys.map((k, i) => ({
		i,
		t: target.get(k)
	})).filter((r) => !!r.t);
	const n = next.n;
	const m = rows.length;
	const buf = new Float64Array(fn.keys.length);
	const F = (x, out) => {
		fn.eval(x, buf);
		rows.forEach((r, k) => out[k] = buf[r.i]);
	};
	const prevIdx = new Map(prev.derivation.coords.map((c, i) => [c.sym, i]));
	const pieceOf = new Map(pieces.map((p) => [p.id, p.from]));
	const x = new Float64Array(n);
	next.derivation.coords.forEach((c, i) => {
		const same = prevIdx.get(c.sym);
		if (same !== void 0) x[i] = q[same];
		else if (/^th\d+$/.test(c.sym) && prevIdx.has(`th${pieceOf.get(Number(c.sym.slice(2)))}`)) x[i] = q[prevIdx.get(`th${pieceOf.get(Number(c.sym.slice(2)))}`)];
		else if (/^[xy]\d+$/.test(c.sym) && target.has(c.sym)) x[i] = target.get(c.sym)[0];
	});
	const r = new Float64Array(m);
	const fp = new Float64Array(m);
	const J = new Float64Array(m * n);
	const jacobian = () => {
		F(x, r);
		for (let j = 0; j < n; j++) {
			const e = 1e-7 * Math.max(1, Math.abs(x[j]));
			const xj = x[j];
			x[j] = xj + e;
			F(x, fp);
			x[j] = xj;
			for (let k = 0; k < m; k++) J[k * n + j] = (fp[k] - r[k]) / e;
		}
	};
	/** Least squares J z = rhs (regularised a little, for coordinates nothing here depends on). */
	const solve = (rhs) => {
		const A = new Float64Array(n * n);
		const z = new Float64Array(n);
		let tr = 0;
		for (let a = 0; a < n; a++) {
			let s = 0;
			for (let k = 0; k < m; k++) s += J[k * n + a] * rhs[k];
			z[a] = s;
			for (let b = a; b < n; b++) {
				let t = 0;
				for (let k = 0; k < m; k++) t += J[k * n + a] * J[k * n + b];
				A[a * n + b] = A[b * n + a] = t;
			}
			tr += A[a * n + a];
		}
		const eps = 1e-12 * (tr / Math.max(n, 1)) + 1e-15;
		for (let a = 0; a < n; a++) A[a * n + a] += eps;
		return solveInPlace(A, z, n) ? z : new Float64Array(n);
	};
	for (let it = 0; it < 30; it++) {
		jacobian();
		const res = new Float64Array(m);
		for (let k = 0; k < m; k++) res[k] = rows[k].t[0] - r[k];
		const dx = solve(res);
		let step = 0;
		for (let j = 0; j < n; j++) {
			x[j] += dx[j];
			step = Math.max(step, Math.abs(dx[j]));
		}
		if (step < 1e-13) break;
	}
	jacobian();
	return {
		q: x,
		qd: solve(Float64Array.from(rows, (row) => row.t[1]))
	};
}
// src/cas/codegen.ts
/**
* Compiles symbolic polynomials (cas/poly) into plain JavaScript functions, split into chunks small enough for V8 to optimise.
*
* @module
*/
/**
* Statements per generated function. V8 does not optimize very large functions, and a big
* mechanism (a 30-link chain has thousands of terms in its mass matrix) would otherwise run
* in the interpreter, about ten times slower. So the code is split into chunks this size.
*/
var CHUNK_TERMS = 300;
/**
* Compile a list of polynomials into one JavaScript function
*   (q, qd, p, out) => { out[i] = outputs[i](q, qd, p) }.
*
* Common subexpressions are eliminated at the atom level: every sin/cos and every power that
* appears is computed once into a scratch array t, which the output chunks then read.
*/
function compile(outputs, inputs) {
	const symVar = /* @__PURE__ */ new Map();
	inputs.coords.forEach((n, i) => symVar.set(n, `q[${i}]`));
	inputs.vels.forEach((n, i) => symVar.set(n, `qd[${i}]`));
	inputs.params.forEach((n, i) => symVar.set(n, `p[${i}]`));
	const atomLines = [];
	const slot = /* @__PURE__ */ new Map();
	let nSlots = 0;
	const argExpr = (arg) => arg.map(([n, c]) => {
		const v = symVar.get(n);
		if (!v) throw new Error(`codegen: unbound symbol ${n}`);
		return c === 1 ? v : `${c}*${v}`;
	}).join(" + ");
	const atomRef = (key) => {
		const known = slot.get(key);
		if (known) return known;
		const a = atomOf(key);
		if (a.kind === "sym") {
			const src = symVar.get(a.name);
			if (!src) throw new Error(`codegen: unbound symbol ${a.name}`);
			slot.set(key, src);
			return src;
		}
		const v = `t[${nSlots++}]`;
		atomLines.push(`${v} = Math.${a.kind}(${argExpr(a.arg)});`);
		slot.set(key, v);
		return v;
	};
	const powRef = (key, pw) => {
		const base = atomRef(key);
		if (pw === 1) return base;
		const id = `${key}^${pw}`;
		let v = slot.get(id);
		if (!v) {
			v = `t[${nSlots++}]`;
			atomLines.push(`${v} = ${pw === 2 ? `${base}*${base}` : `${base}**${pw}`};`);
			slot.set(id, v);
		}
		return v;
	};
	const bodyLines = [];
	outputs.forEach((poly, i) => {
		const terms = [...poly.terms.values()].map((t) => [String(t.coef), ...t.mono.map(([k, pw]) => powRef(k, pw))].join("*"));
		if (!terms.length) bodyLines.push(`out[${i}] = 0;`);
		for (let k = 0; k < terms.length; k += CHUNK_TERMS / 3) bodyLines.push(`out[${i}] ${k ? "+=" : "="} ${terms.slice(k, k + CHUNK_TERMS / 3).join(" + ")};`);
	});
	const chunks = [];
	const group = (lines) => {
		let cur = [];
		let cost = 0;
		const flush = () => {
			if (!cur.length) return;
			chunks.push(new Function("q", "qd", "p", "out", "t", `"use strict";\n${cur.join("\n")}`));
			cur = [];
			cost = 0;
		};
		for (const line of lines) {
			const c = line.split("*").length;
			if (cost + c > CHUNK_TERMS * 3) flush();
			cur.push(line);
			cost += c;
		}
		flush();
	};
	group(atomLines);
	group(bodyLines);
	const t = new Float64Array(Math.max(nSlots, 1));
	if (chunks.length === 1) {
		const only = chunks[0];
		return (q, qd, p, out) => only(q, qd, p, out, t);
	}
	return (q, qd, p, out) => {
		for (let k = 0; k < chunks.length; k++) chunks[k](q, qd, p, out, t);
	};
}
// src/mechanics/simulate/SliderStops.ts
/**
* Slider end stops: past an end of its rail a joint hits a stop, a spring-damper scaled by the
* effective mass along the rail (the same contact model as the ground), applied as a generalized
* force along ∂s/∂q; on a body's rail the stop pushes the body back too.
*
* @module
*/
/** The slider end stops of a running simulation. */
var SliderStops = class {
	sim;
	/** Slider end stops: travel and gradient per stop, and the effective mass when touching (per end). */
	stopBuf;
	stopMass;
	stopFresh;
	stopGrad;
	/**
	* How far each slider joint is past its stops: for stop k, end 0 (min) and end 1 (max), the
	* depth δ ≥ 0 and the sign of the push along ∂s/∂q (+1 pushes s up, off the min stop).
	*/
	stopDepths(k) {
		const st = this.sim.sys.derivation.sliderStops[k];
		const s = this.stopBuf[k * (this.sim.n + 1)];
		return [[st.min !== null ? st.min - s : -Infinity, 1], [st.max !== null ? s - st.max : -Infinity, -1]];
	}
	/**
	* Slider end stops, treated like the ground: past an end by δ, the joint is pushed back along
	* its rail by F = max(0, k δ + c δ̇), k = m ω², c = 2ζmω, m the effective mass along ∂s/∂q, as
	* the generalized force Q = ±F ∂s/∂q (on a body's rail this pushes the body back as well).
	*/
	applyStops(q, qd, f, stage) {
		const stops = this.sim.sys.derivation.sliderStops;
		if (!stops.length) return;
		const { n, sys } = this.sim, { stopBuf, stopMass, stopGrad: g } = this;
		sys.stops(q, stopBuf);
		let power = 0;
		stops.forEach((st, k) => {
			const o = k * (n + 1);
			for (let m = 0; m < n; m++) g[m] = stopBuf[o + 1 + m];
			let sd = 0;
			for (let m = 0; m < n; m++) sd += g[m] * qd[m];
			this.stopDepths(k).forEach(([delta, push], end) => {
				if (delta <= 0) return;
				const key = 2 * k + end;
				let mass = stopMass[key];
				if (mass === null) {
					const w = this.sim.mobility(q, g);
					if (w < 1e-12) return;
					mass = stopMass[key] = 1 / w;
					this.stopFresh[key] = true;
				}
				const w0 = 250;
				const kk = mass * w0 * w0;
				const ddelta = -push * sd;
				let F = kk * delta + 2 * dampingRatio(st.restitution) * mass * w0 * ddelta;
				if (F < 0) F = 0;
				for (let m = 0; m < n; m++) f[m] += push * F * g[m];
				this.sim.capture?.stops.push({
					joint: st.joint,
					along: push * F
				});
				power += ddelta * (F - kk * delta);
			});
		});
		if (stage >= 0) this.sim.stageContactPower[stage] += power;
	}
	/** Forget stops the joints have left; true if any joint is at, or within reach of, a stop. */
	updateStops(h) {
		const stops = this.sim.sys.derivation.sliderStops;
		if (!stops.length) return false;
		const { n, sys, q, qd } = this.sim, { stopBuf, stopMass } = this;
		sys.stops(q, stopBuf);
		let near = false;
		stops.forEach((_, k) => {
			const o = k * (n + 1);
			let sd = 0;
			for (let m = 0; m < n; m++) sd += stopBuf[o + 1 + m] * qd[m];
			this.stopDepths(k).forEach(([delta], end) => {
				const key = 2 * k + end;
				if (delta <= 0) stopMass[key] = null;
				else if (this.stopFresh[key] && stopMass[key] !== null) {
					this.stopFresh[key] = false;
					this.sim.event("stop", Math.abs(sd), stopMass[key]);
				}
				if (delta > -(2 * h * Math.abs(sd) + 1e-4)) near = true;
			});
		});
		return near;
	}
	constructor(sim) {
		this.sim = sim;
		const { n } = sim.sys;
		const d = sim.sys.derivation;
		this.stopBuf = new Float64Array(d.sliderStops.length * (n + 1));
		this.stopMass = d.sliderStops.flatMap(() => [null, null]);
		this.stopFresh = d.sliderStops.flatMap(() => [false, false]);
		this.stopGrad = new Float64Array(n);
	}
};
// src/mechanics/simulate/GroundContact.ts
/**
* Ground contact: joints, gear and wheel rims, and bars resting across terrain peaks, pushed out of
* the ground by a spring-damper whose stiffness is scaled by the effective mass it pushes against
* (MuJoCo's idea: every contact responds at the same rate), with friction that holds until
* μ times the normal force, then slides. Impacts and sliding are counted as heat.
*
* @module
*/
/** Ground contact in a running simulation. */
var GroundContact = class {
	sim;
	candidates;
	contacts;
	disks;
	/** The gear id of each disk. */
	diskGear;
	/** Rim contacts in progress, by "disk:feature" (see diskFeatures). */
	diskContacts = /* @__PURE__ */ new Map();
	/** Bars, by the point indices of their ends, for the terrain's peaks to push on. */
	bars;
	/** Peak–bar contacts in progress, by "peak:bar": the effective mass along the bar's normal. */
	peakContacts = /* @__PURE__ */ new Map();
	Jn;
	Jt;
	/**
	* Fill Jn, Jt (rows of ∂(contact point)/∂q along the ground normal and tangent) for one
	* candidate, with pos and jac already filled, and return its gap above the ground and its
	* position along the ground.
	*/
	contactGeometry(c, g) {
		const { n, pos, jac } = this.sim, { Jn, Jt } = this;
		const i = c.point;
		const px = pos[2 * i];
		const py = pos[2 * i + 1];
		const seg = this.terrain(g).at(px);
		const { nx, ny, tx, ty } = seg;
		for (let m = 0; m < n; m++) {
			const jx = jac[i * 2 * n + m];
			const jy = jac[i * 2 * n + n + m];
			Jn[m] = nx * jx + ny * jy;
			Jt[m] = tx * jx + ty * jy;
		}
		return {
			gap: nx * (px - seg.x0) + ny * (py - seg.y0),
			along: seg.s + tx * (px - seg.x0) + ty * (py - seg.y0),
			nx,
			ny,
			tx,
			ty
		};
	}
	/**
	* The places where rim `k` touches the terrain, or is within `margin` of it (pos filled): the
	* inside of each segment its centre is above (at a valley it can touch both sides), and each
	* waypoint at a crest whose corner region holds the centre (where it rolls over the peak).
	*/
	diskFeatures(k, g, margin) {
		const { point, radius: R } = this.disks[k];
		const cx = this.sim.pos[2 * point];
		const cy = this.sim.pos[2 * point + 1];
		const reach = R + margin;
		const segs = this.terrain(g).segments();
		const out = [];
		segs.forEach((sg, i) => {
			if (cx < Math.min(sg.x0, sg.x1) - reach || cx > Math.max(sg.x0, sg.x1) + reach) return;
			const [rx, ry] = [cx - sg.x0, cy - sg.y0];
			const u = rx * sg.tx + ry * sg.ty;
			const h = rx * sg.nx + ry * sg.ny;
			if (u > 0 && u < sg.L && h > 0 && h < reach) out.push({
				key: `${k}:s${i}`,
				gap: h - R,
				nx: sg.nx,
				ny: sg.ny,
				along: sg.s + u
			});
			const crest = segs[i + 1] && this.crestFeature(k, i, sg, segs[i + 1], cx, cy, R, reach);
			if (crest) out.push(crest);
		});
		return out;
	}
	/**
	* The waypoint joining segment i to the next: touched at its corner when the rim's centre is past
	* this segment's end and short of the next one's start, which happens only at a crest.
	*/
	crestFeature(k, i, sg, next, cx, cy, R, reach) {
		const [vx, vy] = [cx - sg.x1, cy - sg.y1];
		if (vx * sg.tx + vy * sg.ty < 0 || vx * next.tx + vy * next.ty > 0) return null;
		const dist = Math.hypot(vx, vy);
		return dist > 1e-9 && dist < reach ? {
			key: `${k}:v${i}`,
			gap: dist - R,
			nx: vx / dist,
			ny: vy / dist,
			along: next.s
		} : null;
	}
	/**
	* Fill Jn, Jt for rim k touching at a point with normal n (towards the centre): that point,
	* r = −R n from the centre, moves with the disk, ṙ_p = ṙ_c + φ̇ k × r, and k × r = R t
	* (t = (n_y, −n_x)), so the spin adds R φ̇ along the ground only.
	*/
	diskJacobians(k, nx, ny) {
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
	terrainCache = null;
	/** The ground's terrain, rebuilt when the ground settings change. */
	terrain(g) {
		if (this.terrainCache?.of !== g) this.terrainCache = {
			of: g,
			terrain: new Terrain(g.points)
		};
		return this.terrainCache.terrain;
	}
	/** Normal and friction force of one touching candidate; also returns the power it dissipates. */
	contactForce(st, g, delta, vn, vt, along, rolling) {
		const w = 250;
		const zeta = dampingRatio(g.restitution);
		const kn = st.mn * w * w;
		let Fn = kn * delta - 2 * zeta * st.mn * w * vn;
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
		const loss = vn * (kn * delta - Fn) - Ft * vt;
		return {
			Fn,
			Ft,
			loss
		};
	}
	/** Add the ground's contact forces Q = Jᵀ(F_n n + F_t t) to f. */
	applyContacts(q, qd, f, stage) {
		const g = this.sim.ground;
		if (stage >= 0) this.sim.stageContactPower[stage] = 0;
		if (!g) return;
		const { n, sys, pos, jac } = this.sim, { Jn, Jt, candidates, contacts } = this;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		let power = 0;
		const push = (gap, along, rolling, state, start, where) => {
			let st = state();
			if (!st) {
				const wn = this.sim.mobility(q, Jn);
				if (wn < 1e-12) return;
				const wt = this.sim.mobility(q, Jt);
				st = {
					mn: 1 / wn,
					mt: wt > 1e-12 ? 1 / wt : 1 / wn,
					anchor: null,
					fresh: true
				};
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
				this.sim.capture.points.push({
					type: "contact",
					at: w.at,
					on: w.on,
					F: [Fn * w.n[0] + Ft * w.t[0], Fn * w.n[1] + Ft * w.t[1]]
				});
			}
		};
		candidates.forEach((c, ci) => {
			const { gap, along, nx, ny, tx, ty } = this.contactGeometry(c, g);
			if (gap < 0) push(gap, along, false, () => contacts[ci], (st) => contacts[ci] = st, () => ({
				at: [pos[2 * c.point], pos[2 * c.point + 1]],
				on: {
					kind: "node",
					id: this.sim.pointIds[c.point]
				},
				F: [0, 0],
				n: [nx, ny],
				t: [tx, ty]
			}));
		});
		const { diskContacts } = this;
		this.disks.forEach((_, k) => {
			for (const ft of this.diskFeatures(k, g, 0)) {
				if (ft.gap >= 0) continue;
				this.diskJacobians(k, ft.nx, ft.ny);
				const dk = this.disks[k];
				push(ft.gap, ft.along, true, () => diskContacts.get(ft.key), (st) => diskContacts.set(ft.key, st), () => ({
					at: [pos[2 * dk.point] - dk.radius * ft.nx, pos[2 * dk.point + 1] - dk.radius * ft.ny],
					on: {
						kind: "gear",
						id: this.diskGear[k]
					},
					F: [0, 0],
					n: [ft.nx, ft.ny],
					t: [ft.ny, -ft.nx]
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
	applyPeaks(q, qd, f, g) {
		const { bars, peakContacts } = this;
		const peaks = this.terrainPeaks(g);
		if (!peaks.length || !bars.length) return 0;
		let power = 0;
		const live = /* @__PURE__ */ new Set();
		for (const [pi, [vx, vy]] of peaks.entries()) bars.forEach((bar, bi) => {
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
	peakTouch(vx, vy, { ia, ib }) {
		const pos = this.sim.pos;
		const [ax, ay, bx, by] = [
			pos[2 * ia],
			pos[2 * ia + 1],
			pos[2 * ib],
			pos[2 * ib + 1]
		];
		const [dx, dy] = [bx - ax, by - ay];
		const L = Math.hypot(dx, dy);
		if (L < 1e-9) return null;
		const s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
		if (s <= .01 || s >= .99) return null;
		let [nx, ny] = [-dy / L, dx / L];
		if (ny < 0) [nx, ny] = [-nx, -ny];
		if (ny < .5) return null;
		const delta = (vx - ax) * nx + (vy - ay) * ny;
		if (delta <= 0 || delta > .05) return null;
		return {
			s,
			nx,
			ny,
			tx: dx / L,
			ty: dy / L,
			delta,
			at: [ax + s * dx, ay + s * dy]
		};
	}
	/**
	* A bar pushed up at a peak, along its normal, by the contact force F = max(0, kδ + cδ̇), with
	* viscous friction along it up to μF; the power dissipated.
	*/
	pushAtPeak(q, qd, f, g, key, bar, c) {
		const { n, jac } = this.sim, { Jn, Jt, peakContacts } = this;
		const { ia, ib } = bar;
		const { s, nx, ny, tx, ty, delta } = c;
		for (let m = 0; m < n; m++) {
			const jx = (1 - s) * jac[ia * 2 * n + m] + s * jac[ib * 2 * n + m];
			const jy = (1 - s) * jac[ia * 2 * n + n + m] + s * jac[ib * 2 * n + n + m];
			Jn[m] = nx * jx + ny * jy;
			Jt[m] = tx * jx + ty * jy;
		}
		let mass = peakContacts.get(key);
		if (mass === void 0) {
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
		const w0 = 250;
		const kk = mass * w0 * w0;
		let Fn = kk * delta - 2 * dampingRatio(g.restitution) * mass * w0 * vn;
		if (Fn < 0) Fn = 0;
		let Ft = -2 * mass * w0 * vt;
		const lim = g.friction * Fn;
		Ft = Math.max(-lim, Math.min(lim, Ft));
		for (let m = 0; m < n; m++) f[m] += Jn[m] * Fn + Jt[m] * Ft;
		this.sim.capture?.points.push({
			type: "contact",
			at: c.at,
			on: {
				kind: "link",
				id: bar.link
			},
			F: [Fn * nx + Ft * tx, Fn * ny + Ft * ty]
		});
		return vn * (kk * delta - Fn) - Ft * vt;
	}
	/** For each peak and bar: how far the peak pokes above the bar's middle (−∞ if it cannot touch). With pos filled. */
	peakDepths(g, each) {
		const { pos } = this.sim, { bars } = this;
		for (const [pi, [vx, vy]] of this.terrainPeaks(g).entries()) bars.forEach(({ ia, ib }, bi) => {
			const [ax, ay, bx, by] = [
				pos[2 * ia],
				pos[2 * ia + 1],
				pos[2 * ib],
				pos[2 * ib + 1]
			];
			const [dx, dy] = [bx - ax, by - ay];
			const L = Math.hypot(dx, dy);
			if (L < 1e-9) return;
			const s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
			if (s <= .01 || s >= .99) return;
			let [nx, ny] = [-dy / L, dx / L];
			if (ny < 0) [nx, ny] = [-nx, -ny];
			if (ny < .5) return;
			const delta = (vx - ax) * nx + (vy - ay) * ny;
			if (delta <= .05) each(`${pi}:${bi}`, delta);
		});
	}
	peakCache = null;
	/** The terrain's convex corners (where it turns downhill), counting the level ends. */
	terrainPeaks(g) {
		if (this.peakCache?.of === g) return this.peakCache.peaks;
		const p = g.points;
		const slope = (i) => i < 0 || i >= p.length - 1 ? 0 : (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1e-9);
		const peaks = p.filter((_, i) => slope(i - 1) - slope(i) > .001);
		this.peakCache = {
			of: g,
			peaks
		};
		return peaks;
	}
	/**
	* After a step: drop contacts that have lifted off, start static friction for new ones, and
	* let a contact pushed past μ F_n slide, moving its anchor to where the friction limit holds.
	*/
	updateContacts(h, w = [
		1 / 6,
		1 / 3,
		1 / 3,
		1 / 6
	]) {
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
		const rate = (J) => {
			let v = 0;
			for (let m = 0; m < n; m++) v += J[m] * qd[m];
			return v;
		};
		if (diskContacts.size) {
			const live = /* @__PURE__ */ new Set();
			this.disks.forEach((dk, k) => {
				for (const ft of this.diskFeatures(k, g, 0)) {
					if (ft.gap >= 0) continue;
					live.add(ft.key);
					const st = diskContacts.get(ft.key);
					if (!st) continue;
					this.diskJacobians(k, ft.nx, ft.ny);
					const [vn, vt] = [rate(Jn), rate(Jt)];
					motion.slip = Math.max(motion.slip, Math.abs(vt));
					motion.rolling = Math.max(motion.rolling, Math.abs(vt - (dk.phi >= 0 ? dk.radius * qd[dk.phi] : 0)));
					if (st.fresh) {
						st.fresh = false;
						this.sim.event("impact", -vn, st.mn);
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
				this.sim.event("impact", -rate(Jn), st.mn);
			}
			if (st.anchor === null) {
				st.anchor = along;
				return;
			}
			motion.scrape = Math.max(motion.scrape, Math.abs(rate(Jt)));
			let vn = 0;
			for (let m = 0; m < n; m++) vn += Jn[m] * qd[m];
			const w = 250;
			const Fn = Math.max(0, st.mn * w * w * -gap - 2 * dampingRatio(g.restitution) * st.mn * w * vn);
			const lim = g.friction * Fn;
			const kt = st.mt * w * w;
			const spring = -kt * (along - st.anchor);
			if (Math.abs(spring) > lim) st.anchor = along + Math.sign(spring) * (lim / kt);
		});
	}
	/** Stored energy of the ground contacts and slider stops, ½ k δ² each. */
	contactEnergy() {
		let V = 0;
		if (this.sim.sys.derivation.sliderStops.length) {
			this.sim.sys.stops(this.sim.q, this.sim.stops.stopBuf);
			this.sim.sys.derivation.sliderStops.forEach((_, k) => this.sim.stops.stopDepths(k).forEach(([delta], end) => {
				const m = this.sim.stops.stopMass[2 * k + end];
				if (delta > 0 && m !== null) V += .5 * m * 250 * 250 * delta * delta;
			}));
		}
		const g = this.sim.ground;
		if (!g) return V;
		const { sys, q, pos, jac } = this.sim, { candidates, contacts } = this;
		if (this.peakContacts.size) {
			sys.positions(q, pos);
			this.peakDepths(g, (key, delta) => {
				const m = this.peakContacts.get(key);
				if (m !== void 0 && delta > 0) V += .5 * m * 250 * 250 * delta * delta;
			});
		}
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		candidates.forEach((c, ci) => {
			const st = contacts[ci];
			if (!st) return;
			const { gap } = this.contactGeometry(c, g);
			if (gap < 0) V += .5 * st.mn * 250 * 250 * gap * gap;
		});
		if (this.diskContacts.size) this.disks.forEach((_, k) => {
			for (const ft of this.diskFeatures(k, g, 0)) {
				const st = this.diskContacts.get(ft.key);
				if (st && ft.gap < 0) V += .5 * st.mn * 250 * 250 * ft.gap * ft.gap;
			}
		});
		return V;
	}
	/** Whether any point touches the ground or could reach it within the next step. */
	nearGround(h) {
		const g = this.sim.ground;
		if (this.contacts.some((c) => c) || this.peakContacts.size || this.diskContacts.size) return true;
		const { n, sys, q, qd, pos, jac } = this.sim, { Jn, candidates } = this;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		let nearPeak = false;
		this.peakDepths(g, (_, delta) => {
			if (delta > -.01) nearPeak = true;
		});
		if (nearPeak) return true;
		const closing = () => {
			let vn = 0;
			for (let m = 0; m < n; m++) vn += Jn[m] * qd[m];
			return 2 * h * Math.max(0, -vn) + 1e-4;
		};
		return candidates.some((c) => this.contactGeometry(c, g).gap < closing()) || this.disks.some((_, k) => this.diskFeatures(k, g, .25).some((ft) => {
			this.diskJacobians(k, ft.nx, ft.ny);
			return ft.gap < closing();
		}));
	}
	constructor(sim) {
		this.sim = sim;
		const sys = sim.sys;
		const { n } = sim.sys;
		const d = sim.sys.derivation;
		this.candidates = [...sys.pointIndex.values()].map((point) => ({ point }));
		this.disks = d.gearDisks.map((g) => ({
			point: sys.pointIndex.get(g.center),
			phi: sys.gearCoord.get(g.id) ?? -1,
			radius: g.radius
		}));
		this.diskGear = d.gearDisks.map((g) => g.id);
		this.contacts = this.candidates.map(() => null);
		const seen = /* @__PURE__ */ new Set();
		this.bars = d.joints.flatMap((j) => j.bars.flatMap((b) => {
			if (seen.has(b.link)) return [];
			seen.add(b.link);
			return [{
				ia: sys.pointIndex.get(b.a),
				ib: sys.pointIndex.get(b.b),
				link: b.link
			}];
		}));
		this.Jn = new Float64Array(n);
		this.Jt = new Float64Array(n);
	}
};
// src/mechanics/simulate/MotorDrive.ts
/** The motors of a running simulation. */
var MotorDrive = class {
	sim;
	motorParams;
	/** For each motor, the fraction s ≤ 1 of its speed–torque damping that a step can follow (see limitMotorDamping). */
	motorStiff = [];
	motorCheck = 0;
	/**
	* Keep every motor's speed–torque line integrable. Its −b ρ̇ against the inertia it drives,
	* m = 1 / gᵀ A g (A the constrained inverse inertia, g its torque's direction), dies away at the
	* rate b / m, which RK4 follows only while b h / m stays under 2.8: a slow motor driving almost
	* nothing (a bascule's motor once its leaf has broken off) would blow the simulation up. Such a
	* motor reaches its no-load speed within a step anyway, so its line is made s = 2 m / (b h)
	* times as steep: τ and b both (s τ − s b ρ̇: the same no-load speed, reached as fast as a step
	* shows) or, under a PID controller, which sets τ itself, b alone. Checked again every 50
	* steps as the mechanism moves (its inertia changes).
	*/
	limitMotorDamping(h) {
		if (this.motorCheck-- > 0 || !this.motorParams.some((m) => m.b >= 0)) return;
		this.motorCheck = 50;
		const p = this.sim.sys.params;
		this.motorStiff = this.motorParams.map((m) => {
			if (m.b < 0 || !(p[m.b] > 0)) return 1;
			const g = new Float64Array(this.sim.n);
			for (const t of m.terms) g[t.coord] += t.k;
			const inv = this.sim.response(this.sim.q, g, g);
			return inv > 0 ? Math.min(1, 2 / (inv * h * p[m.b])) : 1;
		});
	}
	/** Motor k's torque at rates qd, as applied (its speed–torque line, made integrable). */
	motorTorque(k, qd) {
		const m = this.motorParams[k];
		const p = this.sim.sys.params;
		let w = 0;
		for (let i = 0; i < m.terms.length; i++) w += m.terms[i].k * qd[m.terms[i].coord];
		const tau = p[m.tau];
		const b = m.b >= 0 ? p[m.b] : 0;
		const s = this.motorStiff[k] ?? 1;
		if (s >= 1) return tau - b * w;
		return this.sim.controllers.some((c) => c.motor === this.sim.sys.derivation.motors[k].id && c.sign !== 0) ? tau - s * b * w : s * (tau - b * w);
	}
	constructor(sim) {
		this.sim = sim;
		const d = sim.sys.derivation;
		const paramIndex = new Map(d.params.map((p, i) => [p.sym, i]));
		this.motorParams = d.motors.map((m) => ({
			terms: m.terms,
			tau: paramIndex.get(m.tau),
			b: m.b ? paramIndex.get(m.b) : -1
		}));
	}
};
// src/mechanics/simulate/Sensors.ts
/**
* Reading quantities on parts: a joint's or a bar's centre's x and y, a bar's angle, a gear's turn,
* their rates, and a propeller's spin; with ∂(the position or angle)/∂q. The PID controllers and
* the chips read through the same class, so a quantity means the same to both. Positions and
* Jacobians are evaluated once per state (`prepare`), then any number of quantities read from them.
* Reading makes no garbage: the result and its row are reused, valid until the next read.
*
* @module
*/
/** Reads quantities on parts of a running simulation. */
var Sensors = class {
	sim;
	rowBuf = null;
	gears = null;
	out = {
		value: 0,
		rate: null,
		row: null
	};
	constructor(sim) {
		this.sim = sim;
	}
	/** Evaluate positions, Jacobians and gear turns at q, for the reads that follow. */
	prepare(q) {
		const { sys, pos, jac } = this.sim;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		this.gears ??= new Float64Array(sys.gearIds.length);
		if (this.gears.length) sys.gearAngles(q, this.gears);
	}
	/** A quantity at the prepared state, with rates qd; `unwrap` carries a bar's angle across ±180°. */
	read(s, qd, unwrap) {
		(this.rowBuf ??= new Float64Array(this.sim.n)).fill(0);
		const qn = s.quantity;
		if (qn === "spin") return this.spin(s, qd);
		const value = qn === "angle" || qn === "omega" ? this.angle(s, unwrap) : this.position(s, qn === "x" || qn === "vx" ? 0 : 1);
		return value === null ? this.nothing() : this.finish(value, QUANTITY_IS_RATE[qn], qd);
	}
	/** The value, or its rate row · q̇ for a rate, with the row. */
	finish(value, isRate, qd) {
		const row = this.rowBuf;
		let rate = 0;
		for (let m = 0; m < this.sim.n; m++) rate += row[m] * qd[m];
		const out = this.out;
		out.row = row;
		[out.value, out.rate] = isRate ? [rate, null] : [value, rate];
		return out;
	}
	/** A propeller's blade spin rate, from its coordinate; null reading if it has none (braked). */
	spin(s, qd) {
		const pr = this.sim.sys.derivation.propellers.find((x) => x.id === s.gear);
		if (!pr || pr.spin < 0) return this.nothing();
		const out = this.out;
		this.rowBuf[pr.spin] = 1;
		[out.value, out.rate, out.row] = [
			qd[pr.spin],
			null,
			this.rowBuf
		];
		return out;
	}
	/** A bar's angle, or a gear's turn; null if the bar is not in the mechanism. */
	angle(s, unwrap) {
		if (s.a !== void 0 && s.b !== void 0) return this.barAngle(s.a, s.b, unwrap);
		const { sys } = this.sim;
		const gi = sys.gearIds.indexOf(s.gear ?? -1);
		const k = sys.gearCoord.get(s.gear ?? -1) ?? -1;
		if (k >= 0) this.rowBuf[k] = 1;
		return (s.angle0 ?? 0) + (gi >= 0 ? this.gears[gi] : 0);
	}
	/** A bar's direction θ = atan2(dy, dx), unwrapped: ∂θ = (dx ∂dy − dy ∂dx) / L². */
	barAngle(a, b, unwrap) {
		const { n, sys, pos, jac } = this.sim;
		const [ia, ib] = [sys.pointIndex.get(a), sys.pointIndex.get(b)];
		if (ia === void 0 || ib === void 0) return null;
		const row = this.rowBuf;
		const dx = pos[2 * ib] - pos[2 * ia];
		const dy = pos[2 * ib + 1] - pos[2 * ia + 1];
		const L2 = dx * dx + dy * dy || 1e-12;
		for (let m = 0; m < n; m++) {
			const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
			const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
			row[m] = (dx * ddy - dy * ddx) / L2;
		}
		const raw = Math.atan2(dy, dx);
		const prev = unwrap.lastAngle;
		const value = prev === null ? raw : prev + Math.atan2(Math.sin(raw - prev), Math.cos(raw - prev));
		unwrap.lastAngle = value;
		return value;
	}
	/** A joint's coordinate, or a bar's centre's. */
	position(s, axis) {
		if (s.a !== void 0 && s.b !== void 0) return this.pointRow(s.a, axis, .5) + this.pointRow(s.b, axis, .5);
		return this.pointRow(s.point ?? s.center, axis, 1);
	}
	/** No reading: the part is not in the mechanism. */
	nothing() {
		this.out.value = 0;
		this.out.rate = null;
		this.out.row = null;
		return this.out;
	}
	/** Add w ∂(a joint's coordinate)/∂q to the row; w times the coordinate (0 if the joint does not move). */
	pointRow(pid, axis, w) {
		const i = pid === void 0 ? void 0 : this.sim.sys.pointIndex.get(pid);
		if (i === void 0) return 0;
		const { n, pos, jac } = this.sim;
		const row = this.rowBuf;
		for (let m = 0; m < n; m++) row[m] += w * jac[i * 2 * n + axis * n + m];
		return w * pos[2 * i + axis];
	}
};
// src/mechanics/simulate/Controllers.ts
/** Running the PID controllers. */
var Controllers = class {
	sim;
	/** Reads what each controller measures (shared with the chips' sensors). */
	sensors;
	/** Check which way the motor moves the quantity now, and set the sign the controller pushes with. */
	applyDirection(c) {
		c.detected = 0;
		const k = this.sim.sys.derivation.motors.findIndex((m) => m.id === c.motor);
		this.sensors.prepare(this.sim.q);
		const row = this.sensors.read(c.sensor, this.sim.qd, c).row;
		if (k >= 0 && row) {
			const g = new Float64Array(this.sim.n);
			for (const t of this.sim.motors.motorParams[k].terms) g[t.coord] += t.k;
			const r = this.sim.response(this.sim.q, g, row);
			c.detected = Math.abs(r) > 1e-9 ? Math.sign(r) : 0;
		}
		c.sign = c.direction === "forward" ? 1 : c.direction === "reverse" ? -1 : c.detected;
	}
	/**
	* One control step (h = 0 only measures): e = target − y, u = s (K_p e + K_i ∫e − K_d ẏ),
	* clamped to ±max, the integral held while the output is saturated the way the error pushes.
	* ẏ is exact for positions and angles; for rates it is the measurement's change, smoothed
	* over 20 ms.
	*/
	runControllers(h) {
		if (this.sim.controllers.length) this.sensors.prepare(this.sim.q);
		for (const c of this.sim.controllers) {
			const { value, rate } = this.sensors.read(c.sensor, this.sim.qd, c);
			const k = QUANTITY_SCALE[c.sensor.quantity];
			const y = value * k;
			const dy = rate !== null ? rate * k : this.filteredRate(c, y, h);
			c.prevY = y;
			const e = c.target - y;
			const max = Math.abs(c.max);
			const raw = (u) => c.sign * (c.kp * e + c.ki * u - c.kd * dy);
			const free = raw(c.integral + e * h);
			if (h > 0 && !(Math.abs(free) > max && Math.sign(free) === Math.sign(c.sign * e))) c.integral += e * h;
			const u = Math.max(-max, Math.min(max, raw(c.integral)));
			[c.y, c.e, c.u] = [
				y,
				e,
				c.sign === 0 ? 0 : u
			];
			this.sim.setMotorTorque(c.motor, c.u);
		}
	}
	/** A rate measured as the change of y over h, smoothed over 20 ms (0 when only measuring). */
	filteredRate(c, y, h) {
		const raw = c.prevY === null || h <= 0 ? 0 : (y - c.prevY) / h;
		c.dFilt += h > 0 ? (raw - c.dFilt) * (h / (.02 + h)) : 0;
		return c.dFilt;
	}
	constructor(sim) {
		this.sim = sim;
		this.sensors = new Sensors(sim);
	}
};
// src/mechanics/simulate/Propellers.ts
/** The propellers' air in a running simulation. */
var Propellers = class {
	sim;
	gearAngleBuf;
	/** Per propeller, the index of its hub's yaw in gearAngles order (−1 if it cannot turn). */
	propHub;
	/**
	* The air on the propellers, as generalized forces. For a spin of n rev/s (n = φ̇ / 2π),
	* diameter D, air density ρ, hub yaw θ, axis n̂ = (−sin θ, cos θ) and disk line ê = (cos θ, sin θ):
	*   thrust     T = ±ρ D⁴ C_T n|n| − ρ D³ (C_T/J₀) |n| (v · n̂)    (C_T falling linearly with J = V/(nD))
	*   rotor drag H = −ρ D³ C_H |n| (v · ê)                         (the H-force, in the disk's plane)
	*   air torque Q = −ρ D⁵ C_Q n|n| on φ
	* T n̂ + H ê acts at the centre, Q_q = Jᵀ(T n̂ + H ê); the thrust passes through the centre, so
	* it does not turn the hub.
	*/
	applyPropellers(q, qd, f, stage) {
		const props = this.sim.sys.derivation.propellers;
		if (stage >= 0) this.sim.stageAirPower[stage] = 0;
		if (!props.length) return;
		const { n, sys, pos, jac } = this.sim, { gearAngleBuf } = this;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		sys.gearAngles(q, gearAngleBuf);
		let power = 0;
		props.forEach((pr, k) => {
			const i = sys.pointIndex.get(pr.center);
			if (i === void 0) return;
			const th = pr.angle0 + (this.propHub[k] >= 0 ? gearAngleBuf[this.propHub[k]] : 0);
			const [ex, ey] = [Math.cos(th), Math.sin(th)];
			const [nx, ny] = [-ey, ex];
			let vx = 0;
			let vy = 0;
			for (let m = 0; m < n; m++) {
				vx += jac[i * 2 * n + m] * qd[m];
				vy += jac[i * 2 * n + n + m] * qd[m];
			}
			const w = pr.spin >= 0 ? qd[pr.spin] : 0;
			const rev = w / (2 * Math.PI);
			const { rho, ct, cq, j0, ch, hand } = pr.aero;
			const D = 2 * pr.radius;
			const D3 = D * D * D;
			const T = hand * rho * D3 * D * ct * rev * Math.abs(rev) - rho * D3 * (ct / j0) * Math.abs(rev) * (vx * nx + vy * ny);
			const H = -rho * D3 * ch * Math.abs(rev) * (vx * ex + vy * ey);
			const Q = -rho * D3 * D * D * cq * rev * Math.abs(rev);
			const Fx = T * nx + H * ex;
			const Fy = T * ny + H * ey;
			for (let m = 0; m < n; m++) f[m] += jac[i * 2 * n + m] * Fx + jac[i * 2 * n + n + m] * Fy;
			this.sim.capture?.points.push({
				type: "air",
				at: [pos[2 * i], pos[2 * i + 1]],
				on: {
					kind: "gear",
					id: pr.id
				},
				F: [Fx, Fy]
			});
			if (pr.spin >= 0) f[pr.spin] += Q;
			power += Fx * vx + Fy * vy + Q * w;
			if (stage <= 0) this.sim.thrust.set(pr.id, T);
		});
		if (stage >= 0) this.sim.stageAirPower[stage] = power;
	}
	constructor(sim) {
		this.sim = sim;
		const sys = sim.sys;
		const d = sim.sys.derivation;
		this.gearAngleBuf = new Float64Array(sys.gearIds.length);
		this.propHub = d.propellers.map((pr) => sys.gearIds.indexOf(pr.id));
	}
};
// src/mechanics/simulate/FrictionHeat.ts
/**
* Viscous friction in pin joints, rails and gear teeth, from a Rayleigh dissipation function,
* and the heat it makes: each joint and mesh warms by the power it dissipates and cools by
* Newton's law of cooling.
*
* @module
*/
/** Friction and heating in a running simulation. */
var FrictionHeat = class {
	sim;
	stagePower;
	bodyGrad;
	/** Add −∂R/∂q̇ to f and record the power 2R dissipated at every joint and mesh. */
	applyFriction(q, qd, f, power) {
		const { sys, pos, jac, friction } = this.sim;
		const d = sys.derivation;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		d.joints.forEach((jt, ji) => {
			const nb = this.bodyGradients(jt);
			power[ji] = (friction.pin > 0 ? this.pinFriction(nb, qd, f) : 0) + (jt.rail !== null && friction.rail > 0 ? this.railFriction(jt.id, jt.rail, qd, f) : 0);
		});
		if (d.meshes.length) this.meshFriction(q, qd, f, power);
	}
	dotQd(g, qd) {
		let s = 0;
		for (let m = 0; m < this.sim.n; m++) s += g[m] * qd[m];
		return s;
	}
	/** −c v g into f, a friction force on speed v = g · q̇; its power c v². */
	resist(c, g, qd, f) {
		const v = this.dotQd(g, qd);
		for (let m = 0; m < this.sim.n; m++) f[m] -= c * v * g[m];
		return c * v * v;
	}
	/** The angular-velocity gradients ∂ω/∂q̇ of the bodies meeting at a joint, into bodyGrad (the ground's 0); how many. */
	bodyGradients(jt) {
		const { n, sys, pos, jac } = this.sim;
		let nb = 0;
		for (const bar of jt.bars) {
			const [ia, ib] = [sys.pointIndex.get(bar.a), sys.pointIndex.get(bar.b)];
			const dx = pos[2 * ib] - pos[2 * ia];
			const dy = pos[2 * ib + 1] - pos[2 * ia + 1];
			const L2 = dx * dx + dy * dy || 1e-12;
			const g = this.bodyGrad[nb++];
			for (let m = 0; m < n; m++) {
				const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
				const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
				g[m] = (dx * ddy - dy * ddx) / L2;
			}
		}
		for (const gid of jt.gears) {
			const g = this.bodyGrad[nb++];
			g.fill(0);
			const k = sys.gearCoord.get(gid) ?? -1;
			if (k >= 0) g[k] = 1;
		}
		if (jt.ground) this.bodyGrad[nb++].fill(0);
		return nb;
	}
	/** Each pair of the nb bodies at a joint rubs: −c w ∂w/∂q̇ with w their relative turn rate; the power. */
	pinFriction(nb, qd, f) {
		const { n, friction } = this.sim;
		let P = 0;
		for (let a = 0; a < nb; a++) for (let b = a + 1; b < nb; b++) {
			const [ga, gb] = [this.bodyGrad[a], this.bodyGrad[b]];
			let w = 0;
			for (let m = 0; m < n; m++) w += (ga[m] - gb[m]) * qd[m];
			P += friction.pin * w * w;
			for (let m = 0; m < n; m++) f[m] -= friction.pin * w * (ga[m] - gb[m]);
		}
		return P;
	}
	/** Drag along a ground rail at angle `rail`: on the speed v = (cos a, sin a) · ṙ; the power. */
	railFriction(id, rail, qd, f) {
		const { n, sys, jac, friction } = this.sim;
		const ij = sys.pointIndex.get(id);
		const g = this.bodyGrad[0];
		const [c, sn] = [Math.cos(rail), Math.sin(rail)];
		for (let m = 0; m < n; m++) g[m] = c * jac[ij * 2 * n + m] + sn * jac[ij * 2 * n + n + m];
		return this.resist(friction.rail, g, qd, f);
	}
	/** Tooth friction, on each mesh's pitch-line speed. */
	meshFriction(q, qd, f, power) {
		const { n, sys, friction, meshBuf } = this.sim;
		const d = sys.derivation;
		sys.meshGrads(q, meshBuf);
		d.meshes.forEach((_, mi) => power[d.joints.length + mi] = this.resist(friction.mesh, meshBuf.subarray(mi * n, mi * n + n), qd, f));
	}
	/**
	* Heat from friction, averaged over the stages with the integrator's weights (so the energy
	* bookkeeping matches the integrator), then Newton's law of cooling solved exactly:
	* ΔT ← ΔT e^{−h/τ} + (P̄/C) τ (1 − e^{−h/τ}).
	*/
	updateHeat(h, w) {
		const { friction, power, jointHeat, meshHeat } = this.sim, { stagePower } = this;
		const decay = Math.exp(-h / friction.coolingTime);
		const gain = friction.coolingTime * (1 - decay) / friction.heatCapacity;
		const nj = jointHeat.length;
		for (let e = 0; e < power.length; e++) {
			const P = friction.enabled ? w.reduce((s, x, k) => s + x * stagePower[k][e], 0) : 0;
			power[e] = P;
			this.sim.dissipated += P * h;
			const heat = e < nj ? jointHeat : meshHeat;
			const i = e < nj ? e : e - nj;
			heat[i] = heat[i] * decay + P * gain;
		}
	}
	constructor(sim) {
		this.sim = sim;
		const { n } = sim.sys;
		const d = sim.sys.derivation;
		const ne = sim.power.length;
		this.stagePower = Array.from({ length: 7 }, () => new Float64Array(ne));
		const maxBodies = d.joints.reduce((m, j) => Math.max(m, j.bars.length + j.gears.length + 1), 1);
		this.bodyGrad = Array.from({ length: maxBodies }, () => new Float64Array(n));
	}
};
// src/mechanics/simulate/GrabSpring.ts
/** The pull on a grabbed point. */
var GrabSpring = class {
	sim;
	/** Generalized force of the mouse spring: Q = Jᵀ F at the grabbed material point. */
	applyGrab(q, qd, f) {
		const g = this.sim.grab;
		const p = g && this.grabbed(g, q);
		if (!g || !p) return;
		const { n, sys } = this.sim;
		const { rx, ry, J } = p;
		let vx = 0;
		let vy = 0;
		for (let j = 0; j < n; j++) {
			vx += J(0, j) * qd[j];
			vy += J(1, j) * qd[j];
		}
		const c = 1 * Math.sqrt(g.stiffness * Math.max(sys.totalMass, .001));
		const Fx = g.stiffness * (g.target[0] - rx) - c * vx;
		const Fy = g.stiffness * (g.target[1] - ry) - c * vy;
		this.sim.appliedForce = [Fx, Fy];
		for (let j = 0; j < n; j++) f[j] += J(0, j) * Fx + J(1, j) * Fy;
		const on = g.gear ? {
			kind: "gear",
			id: g.gear.id
		} : g.a === g.b ? {
			kind: "node",
			id: g.a
		} : {
			kind: "seg",
			a: g.a,
			b: g.b
		};
		this.sim.capture?.points.push({
			type: "pull",
			at: [rx, ry],
			F: [Fx, Fy],
			on
		});
	}
	/** The grabbed material point r at q and ∂r/∂q (row 0: x, 1: y), or null if its joints are gone. */
	grabbed(g, q) {
		const { n, sys, pos, jac } = this.sim;
		const [ia, ib] = [sys.pointIndex.get(g.a), sys.pointIndex.get(g.b)];
		if (ia === void 0 || ib === void 0) return null;
		sys.positions(q, pos);
		sys.jacobians(q, jac);
		const [wa, wb] = [1 - g.s, g.s];
		const J = (row, j) => wa * jac[ia * 2 * n + row * n + j] + wb * jac[ib * 2 * n + row * n + j];
		const [rx, ry] = [wa * pos[2 * ia] + wb * pos[2 * ib], wa * pos[2 * ia + 1] + wb * pos[2 * ib + 1]];
		if (!g.gear) return {
			rx,
			ry,
			J
		};
		const k = sys.gearCoord.get(g.gear.id) ?? -1;
		const phi = k >= 0 ? q[k] : 0;
		const [c, s] = [Math.cos(phi), Math.sin(phi)];
		const { u, v } = g.gear;
		const [dx, dy] = [-u * s - v * c, u * c - v * s];
		return {
			rx: rx + (u * c - v * s),
			ry: ry + (u * s + v * c),
			J: (row, j) => J(row, j) + (j === k ? row === 0 ? dx : dy : 0)
		};
	}
	constructor(sim) {
		this.sim = sim;
	}
};
// src/mechanics/simulate/Stepper.ts
/**
* Stepping the equations in time with the chosen integrator: explicit Runge–Kutta tableaux (Euler
* through RK4), the partitioned symplectic Euler and velocity Verlet, and adaptive Dormand–Prince
* RK45 (as many sub-steps as its error estimate needs for the tolerance).
*
* @module
*/
/** The integrators. */
var Stepper = class {
	sim;
	/** The adaptive integrator's last sub-step (s), to start the next step's from; and how many it took in the last step. */
	adaptiveDt = 0;
	/** Stage buffers: each stage's q̇ and q̈. */
	stageV = [];
	stageA = [];
	/** Scratch for a step (reused, so stepping makes no garbage): its start q0, q̇0, and a stage's q and q̇. */
	q0;
	v0;
	tq;
	tv;
	/** One step of h with the chosen integrator (the adaptive one in sub-steps), then the bookkeeping and constraint clean-up. */
	rkStep(h) {
		const { n } = this.sim;
		if (n === 0) return true;
		if (this.sim.integrator === "rk45") return this.adaptiveStep(h);
		const { q0, v0 } = this;
		q0.set(this.sim.q);
		v0.set(this.sim.qd);
		const weights = this.sim.integrator === "symplectic-euler" || this.sim.integrator === "verlet" ? this.partitionedStep(h, q0, v0) : this.tableauStep(TABLEAUX[this.sim.integrator] ?? TABLEAUX.rk4, h, q0, v0);
		if (!weights) return false;
		return this.sim.finishStep(h, weights);
	}
	/**
	* An explicit Runge–Kutta step by tableau T from (q0, v0) into q, q̇: stage i at
	* (q0 + h Σ a_ij v_j, v0 + h Σ a_ij a_j), then q ← q0 + h Σ b_i v_i, q̇ ← v0 + h Σ b_i a_i.
	* Its weights b (for the bookkeeping), or null if a stage failed.
	*/
	tableauStep(T, h, q0, v0) {
		const { n } = this.sim, { stageV: V, stageA: A, tq, tv } = this;
		for (let s = 0; s < T.c.length; s++) {
			tq.set(q0);
			tv.set(v0);
			const row = T.a[s];
			for (let k = 0; k < row.length; k++) {
				const w = row[k];
				if (!w) continue;
				for (let i = 0; i < n; i++) {
					tq[i] += h * w * V[k][i];
					tv[i] += h * w * A[k][i];
				}
			}
			V[s].set(tv);
			if (!this.sim.accelerations(tq, tv, A[s], s)) return null;
		}
		for (let i = 0; i < n; i++) {
			let dq = 0;
			let dv = 0;
			for (let s = 0; s < T.b.length; s++) {
				dq += T.b[s] * V[s][i];
				dv += T.b[s] * A[s][i];
			}
			this.sim.q[i] = q0[i] + h * dq;
			this.sim.qd[i] = v0[i] + h * dv;
		}
		return T.b;
	}
	/**
	* The partitioned integrators, q and q̇ apart. Symplectic Euler: q̇ ← v0 + h q̈(q0, v0), then
	* q ← q0 + h q̇ (the new q̇). Velocity Verlet: q ← q0 + h v0 + ½h² a0, then
	* q̇ ← v0 + ½h (a0 + q̈(q, v0 + h a0)) (the end's q̇ predicted, as the forces depend on it).
	*/
	partitionedStep(h, q0, v0) {
		const { n } = this.sim, { stageA: A } = this;
		if (!this.sim.accelerations(q0, v0, A[0], 0)) return null;
		if (this.sim.integrator === "symplectic-euler") {
			for (let i = 0; i < n; i++) {
				this.sim.qd[i] = v0[i] + h * A[0][i];
				this.sim.q[i] = q0[i] + h * this.sim.qd[i];
			}
			return [1];
		}
		const vp = this.tv;
		for (let i = 0; i < n; i++) {
			this.sim.q[i] = q0[i] + h * v0[i] + .5 * h * h * A[0][i];
			vp[i] = v0[i] + h * A[0][i];
		}
		if (!this.sim.accelerations(this.sim.q, vp, A[1], 1)) return null;
		for (let i = 0; i < n; i++) this.sim.qd[i] = v0[i] + .5 * h * (A[0][i] + A[1][i]);
		return [.5, .5];
	}
	/**
	* Dormand–Prince RK45 over h: sub-steps sized by its error estimate, the largest error
	* |y₅ − y₄| / (tol (1 + |y|)) over q and q̇ kept at most 1; a sub-step too large is tried again
	* smaller, each one taken is finished (bookkeeping, projection, contacts) as a step of its own.
	*/
	adaptiveStep(h) {
		const tol = Math.max(this.sim.tolerance, 1e-12);
		let left = h;
		let dt = Math.min(h, this.adaptiveDt > 0 ? this.adaptiveDt : h);
		this.sim.adaptiveSteps = 0;
		for (let guard = 1; left > 1e-12; guard++) {
			if (guard > 2e4) return false;
			dt = Math.min(dt, left);
			const { q0, v0 } = this;
			q0.set(this.sim.q);
			v0.set(this.sim.qd);
			if (!this.tableauStep(DOPRI, dt, q0, v0)) return false;
			const err = this.dopriError(dt, tol);
			const grow = err > 0 ? .9 * err ** -.2 : 5;
			if (err <= 1 || dt <= 1e-7) {
				if (!this.sim.finishStep(dt, DOPRI.b)) return false;
				left -= dt;
				this.sim.adaptiveSteps++;
				dt *= Math.min(5, Math.max(.2, grow));
				this.adaptiveDt = dt;
			} else {
				this.sim.q.set(q0);
				this.sim.qd.set(v0);
				dt *= Math.max(.1, grow);
			}
		}
		return true;
	}
	/** The sub-step's error, the 5th-order result against the 4th-order one: max |y₅ − y₄| / (tol (1 + |y|)) over q and q̇. */
	dopriError(dt, tol) {
		const { n } = this.sim, { stageV: V, stageA: A } = this;
		let err = 0;
		for (let i = 0; i < n; i++) {
			let eq = 0;
			let ev = 0;
			for (let s = 0; s < 7; s++) {
				const d = DOPRI.b[s] - DOPRI.e[s];
				eq += d * V[s][i];
				ev += d * A[s][i];
			}
			err = Math.max(err, Math.abs(dt * eq) / (tol * (1 + Math.abs(this.sim.q[i]))), Math.abs(dt * ev) / (tol * (1 + Math.abs(this.sim.qd[i]))));
		}
		return err;
	}
	constructor(sim) {
		this.sim = sim;
		const { n } = sim.sys;
		this.stageV = Array.from({ length: 7 }, () => new Float64Array(n));
		this.stageA = Array.from({ length: 7 }, () => new Float64Array(n));
		[this.q0, this.v0, this.tq, this.tv] = [
			0,
			1,
			2,
			3
		].map(() => new Float64Array(n));
	}
};
// src/mechanics/simulate.ts
/**
* Simulates a derived mechanism. `NumericSystem` holds the compiled equations; `Simulator` steps them with the chosen integrator, adding contact, friction and heating, motors, PID control, propellers and the user's pull.
*
* @module
*/
/**
* The equations a simulation evaluates, each set a list of polynomials in the coordinates, their
* rates and the parameters: M's upper triangle (row by row), f, Φ, Φ_q (row by row), γ, the
* active joints' positions (x, y each) and their Jacobians (∂x/∂q then ∂y/∂q per joint), T and V,
* per spring [D, ½∂D/∂q…], the gears' turns, per mesh ∂v_pitch/∂q̇, per slider stop [s, ∂s/∂q…],
* and the housings' turns. NumericSystem compiles exactly these, and a mechanism package exports
* exactly these, so the two never differ.
*/
function equationSets(d) {
	const coords = d.coords.map((c) => c.sym);
	const pos = [];
	const jac = [];
	for (const id of d.activePoints) {
		const [x, y] = d.positions.get(id);
		pos.push(x, y);
		for (const c of coords) jac.push(x.diff(c));
		for (const c of coords) jac.push(y.diff(c));
	}
	return {
		mass: d.M.flatMap((row, i) => row.slice(i)),
		force: d.f,
		phi: d.constraints.map((c) => c.phi),
		phiQ: d.phiQ.flat(),
		gamma: d.gamma,
		pos,
		jac,
		energy: [d.T, d.V],
		springs: d.springs.flatMap((sp) => [sp.D, ...sp.grad]),
		gearAngles: d.gearAngles.map((ga) => ga.angle),
		meshGrads: d.meshes.flatMap((m) => m.pitchGrad),
		stops: d.sliderStops.flatMap((st) => [st.s, ...st.grad]),
		motorAngles: d.motorAngles.map((m) => m.angle)
	};
}
/** The symbolic derivation compiled to fast numeric functions. */
var NumericSystem = class {
	derivation;
	n;
	nc;
	params;
	pointIndex;
	totalMass;
	massFn;
	massBuf;
	forceFn;
	phiFn;
	phiQFn;
	gammaFn;
	posFn;
	jacFn;
	energyFn;
	/** Per spring: [D, ½∂D/∂q_0, …, ½∂D/∂q_{n−1}]. */
	springFn;
	springParams;
	springBuf;
	gearAngleFn;
	/** Per slider stop: [s, ∂s/∂q_0, …, ∂s/∂q_{n−1}]. */
	stopFn;
	motorAngleFn;
	meshGradFn;
	/** Gear ids in gearAngles order, and the index of each gear's φ in q (−1 when locked). */
	gearIds;
	gearCoord;
	constructor(derivation) {
		this.derivation = derivation;
		const d = derivation;
		const inputs = {
			coords: d.coords.map((c) => c.sym),
			vels: d.coords.map((c) => c.vel),
			params: d.params.map((p) => p.sym)
		};
		this.n = d.coords.length;
		this.nc = d.constraints.length;
		this.params = Float64Array.from(d.params.map((p) => p.value));
		this.pointIndex = new Map(d.activePoints.map((id, i) => [id, i]));
		this.totalMass = d.params.filter((p) => p.unit === "kg").reduce((s, p) => s + p.value, 0);
		const eq = equationSets(d);
		this.massFn = compile(eq.mass, inputs);
		this.massBuf = new Float64Array(this.n * (this.n + 1) / 2);
		this.forceFn = compile(eq.force, inputs);
		this.phiFn = compile(eq.phi, inputs);
		this.phiQFn = compile(eq.phiQ, inputs);
		this.gammaFn = compile(eq.gamma, inputs);
		this.posFn = compile(eq.pos, inputs);
		this.jacFn = compile(eq.jac, inputs);
		this.energyFn = compile(eq.energy, inputs);
		const paramIndex = new Map(d.params.map((p, i) => [p.sym, i]));
		this.springParams = d.springs.map((sp) => ({
			k: paramIndex.get(sp.k),
			rest: paramIndex.get(sp.rest),
			tensionOnly: sp.tensionOnly
		}));
		this.springFn = compile(eq.springs, inputs);
		this.springBuf = new Float64Array(d.springs.length * (this.n + 1));
		this.gearIds = d.gearAngles.map((ga) => ga.id);
		this.gearAngleFn = compile(eq.gearAngles, inputs);
		this.gearCoord = new Map(this.gearIds.map((id) => [id, d.gearCoords.find((g) => g.id === id)?.coord ?? -1]));
		this.meshGradFn = compile(eq.meshGrads, inputs);
		this.stopFn = compile(eq.stops, inputs);
		this.motorAngleFn = compile(eq.motorAngles, inputs);
	}
	/** Turn ψ of every motor housing, in derivation.motorAngles order. */
	motorAngles(q, out) {
		this.motorAngleFn(q, EMPTY, this.params, out);
	}
	/** Per slider stop: its travel s and ∂s/∂q (n + 1 entries each, concatenated). */
	stops(q, out) {
		this.stopFn(q, EMPTY, this.params, out);
	}
	/** Per mesh, ∂v_pitch/∂q̇ (n entries each, concatenated). */
	meshGrads(q, out) {
		this.meshGradFn(q, EMPTY, this.params, out);
	}
	/** Rotation φ of every gear, in gearIds order. */
	gearAngles(q, out) {
		this.gearAngleFn(q, EMPTY, this.params, out);
	}
	mass(q, out) {
		const { n, massBuf: u } = this;
		this.massFn(q, EMPTY, this.params, u);
		for (let i = 0, k = 0; i < n; i++) for (let j = i; j < n; j++, k++) {
			out[i * n + j] = u[k];
			out[j * n + i] = u[k];
		}
	}
	/** f(q, q̇), including the spring forces −∂V_s/∂q. */
	force(q, qd, out) {
		this.forceFn(q, qd, this.params, out);
		const { n, springParams, springBuf: buf, params } = this;
		if (!springParams.length) return;
		this.springFn(q, EMPTY, params, buf);
		springParams.forEach((sp, j) => {
			const o = j * (n + 1);
			const len = Math.sqrt(Math.max(buf[o], 0));
			const rest = params[sp.rest];
			if (sp.tensionOnly && len < rest) return;
			const c = rest === 0 ? params[sp.k] : params[sp.k] * (1 - rest / Math.max(len, 1e-9));
			for (let i = 0; i < n; i++) out[i] -= c * buf[o + 1 + i];
		});
	}
	/** Σ ½ k (ℓ − ℓ₀)² over all springs (tension-only ones only while stretched). */
	springEnergy(q) {
		const { n, springParams, springBuf: buf, params } = this;
		if (!springParams.length) return 0;
		this.springFn(q, EMPTY, params, buf);
		let V = 0;
		springParams.forEach((sp, j) => {
			const stretch = Math.sqrt(Math.max(buf[j * (n + 1)], 0)) - params[sp.rest];
			if (!sp.tensionOnly || stretch > 0) V += .5 * params[sp.k] * stretch * stretch;
		});
		return V;
	}
	phi(q, out) {
		this.phiFn(q, EMPTY, this.params, out);
	}
	phiQ(q, out) {
		this.phiQFn(q, EMPTY, this.params, out);
	}
	gamma(q, qd, out) {
		this.gammaFn(q, qd, this.params, out);
	}
	/** Positions of all active joints, [x0, y0, x1, y1, …] in activePoints order. */
	positions(q, out) {
		this.posFn(q, EMPTY, this.params, out);
	}
	/** Per joint: 2×n Jacobian ∂r/∂q, row-major, concatenated in activePoints order. */
	jacobians(q, out) {
		this.jacFn(q, EMPTY, this.params, out);
	}
	energy(q, qd) {
		const out = /* @__PURE__ */ new Float64Array(2);
		this.energyFn(q, qd, this.params, out);
		return {
			T: out[0],
			V: out[1] + this.springEnergy(q)
		};
	}
};
var EMPTY = /* @__PURE__ */ new Float64Array(0);
/**
* The terrain line, ready for queries: for an x, the segment under it (or the level extension
* beyond an end), its normal n and direction t, and the distance along the terrain from the
* first waypoint to the segment's start (so friction anchors stay put across segments).
*/
var Terrain = class {
	xs;
	ys;
	s0;
	constructor(points) {
		this.xs = points.map((p) => p[0]);
		this.ys = points.map((p) => p[1]);
		this.s0 = [0];
		for (let i = 1; i < points.length; i++) this.s0.push(this.s0[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.ys[i] - this.ys[i - 1]));
	}
	segs = null;
	/**
	* The terrain as straight pieces, left to right: the level run in from the left, the segments
	* between waypoints, and the level run out to the right. Waypoint k joins pieces k and k + 1.
	*/
	segments() {
		if (this.segs) return this.segs;
		const { xs, ys, s0 } = this;
		const far = 1e6;
		const last = xs.length - 1;
		const piece = (x0, y0, x1, y1, s) => {
			const L = Math.hypot(x1 - x0, y1 - y0) || 1e-12;
			const [tx, ty] = [(x1 - x0) / L, (y1 - y0) / L];
			return {
				x0,
				y0,
				x1,
				y1,
				tx,
				ty,
				nx: -ty,
				ny: tx,
				L,
				s
			};
		};
		const out = [piece(xs[0] - far, ys[0], xs[0], ys[0], -1e6)];
		for (let i = 0; i < last; i++) out.push(piece(xs[i], ys[i], xs[i + 1], ys[i + 1], s0[i]));
		out.push(piece(xs[last], ys[last], xs[last] + far, ys[last], s0[last]));
		return this.segs = out;
	}
	/** The segment under x: its start point, unit direction t, normal n = k × t, and arc length at its start. */
	at(x) {
		const { xs, ys, s0 } = this;
		const last = xs.length - 1;
		if (x <= xs[0]) return {
			x0: xs[0],
			y0: ys[0],
			tx: 1,
			ty: 0,
			nx: 0,
			ny: 1,
			s: 0
		};
		if (x >= xs[last]) return {
			x0: xs[last],
			y0: ys[last],
			tx: 1,
			ty: 0,
			nx: 0,
			ny: 1,
			s: s0[last]
		};
		let [lo, hi] = [0, last];
		while (hi - lo > 1) {
			const mid = lo + hi >> 1;
			if (xs[mid] <= x) lo = mid;
			else hi = mid;
		}
		const [dx, dy] = [xs[hi] - xs[lo], ys[hi] - ys[lo]];
		const L = Math.hypot(dx, dy) || 1;
		return {
			x0: xs[lo],
			y0: ys[lo],
			tx: dx / L,
			ty: dy / L,
			nx: -dy / L,
			ny: dx / L,
			s: s0[lo]
		};
	}
};
/** Largest contact damping ratio: 2ζω h stays within RK4's stable range at the 1 ms step. */
var MAX_ZETA = 4;
/**
* Restitution of the contact spring-damper with damping ratio ζ. Its force is clamped at zero
* (the ground cannot pull), so the point leaves while still slightly below the ground and a
* little faster than the textbook e = exp(−ζπ/√(1−ζ²)): even ζ = 1 bounces back at 0.135.
* Found by integrating the unit contact δ'' = −max(0, δ + 2ζδ') from δ' = 1 until δ = 0.
*/
function clampedRestitution(zeta) {
	const dt = .002;
	const acc = (d, v) => -Math.max(0, d + 2 * zeta * v);
	let [d, v] = [0, 1];
	for (let i = 0; i < 2e4; i++) {
		const k1v = acc(d, v);
		const k2v = acc(d + dt / 2 * v, v + dt / 2 * k1v);
		const k3v = acc(d + dt / 2 * (v + dt / 2 * k1v), v + dt / 2 * k2v);
		const k4v = acc(d + dt * (v + dt / 2 * k2v), v + dt * k3v);
		d += dt / 6 * (v + 2 * (v + dt / 2 * k1v) + 2 * (v + dt / 2 * k2v) + (v + dt * k3v));
		v += dt / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
		if (d <= 0) return Math.max(0, -v);
	}
	return 0;
}
var zetaCache = /* @__PURE__ */ new Map();
/** The damping ratio whose clamped contact has restitution e (e below about 0.014 gives ζ = 4). */
function dampingRatio(e) {
	const key = Math.round(Math.min(Math.max(e, 0), 1) * 1e3) / 1e3;
	let z = zetaCache.get(key);
	if (z === void 0) {
		let [lo, hi] = [0, MAX_ZETA];
		if (clampedRestitution(hi) >= key) z = hi;
		else {
			for (let i = 0; i < 40; i++) {
				const mid = (lo + hi) / 2;
				if (clampedRestitution(mid) > key) lo = mid;
				else hi = mid;
			}
			z = (lo + hi) / 2;
		}
		zetaCache.set(key, z);
	}
	return z;
}
var INTEGRATORS = {
	euler: {
		name: "Euler (explicit)",
		order: 1,
		evaluations: 1,
		note: "the simplest; gains energy, needs small steps"
	},
	"symplectic-euler": {
		name: "Symplectic Euler",
		order: 1,
		evaluations: 1,
		note: "first order, but keeps the energy of a swinging system bounded"
	},
	midpoint: {
		name: "Midpoint (RK2)",
		order: 2,
		evaluations: 2,
		note: "second order, two evaluations"
	},
	heun: {
		name: "Heun (RK2, trapezoid)",
		order: 2,
		evaluations: 2,
		note: "second order, two evaluations"
	},
	verlet: {
		name: "Velocity Verlet",
		order: 2,
		evaluations: 2,
		note: "second order and symplectic for conservative forces: the energy wobbles but does not drift"
	},
	rk3: {
		name: "Kutta's RK3",
		order: 3,
		evaluations: 3,
		note: "third order, three evaluations"
	},
	rk4: {
		name: "Runge–Kutta 4 (classic)",
		order: 4,
		evaluations: 4,
		note: "fourth order; the default"
	},
	rk45: {
		name: "Dormand–Prince RK45 (adaptive)",
		order: 5,
		evaluations: 7,
		note: "fifth order with an error estimate: the step is the most it takes, smaller where the motion needs it"
	}
};
var TABLEAUX = {
	euler: {
		c: [0],
		a: [[]],
		b: [1]
	},
	midpoint: {
		c: [0, .5],
		a: [[], [.5]],
		b: [0, 1]
	},
	heun: {
		c: [0, 1],
		a: [[], [1]],
		b: [.5, .5]
	},
	rk3: {
		c: [
			0,
			.5,
			1
		],
		a: [
			[],
			[.5],
			[-1, 2]
		],
		b: [
			1 / 6,
			2 / 3,
			1 / 6
		]
	},
	rk4: {
		c: [
			0,
			.5,
			.5,
			1
		],
		a: [
			[],
			[.5],
			[0, .5],
			[
				0,
				0,
				1
			]
		],
		b: [
			1 / 6,
			1 / 3,
			1 / 3,
			1 / 6
		]
	}
};
/** Dormand–Prince 5(4): its stages, its 5th-order weights, and the 4th-order ones for the error. */
var DOPRI = {
	c: [
		0,
		1 / 5,
		3 / 10,
		4 / 5,
		8 / 9,
		1,
		1
	],
	a: [
		[],
		[1 / 5],
		[3 / 40, 9 / 40],
		[
			44 / 45,
			-56 / 15,
			32 / 9
		],
		[
			19372 / 6561,
			-25360 / 2187,
			64448 / 6561,
			-212 / 729
		],
		[
			9017 / 3168,
			-355 / 33,
			46732 / 5247,
			49 / 176,
			-5103 / 18656
		],
		[
			35 / 384,
			0,
			500 / 1113,
			125 / 192,
			-2187 / 6784,
			11 / 84
		]
	],
	b: [
		35 / 384,
		0,
		500 / 1113,
		125 / 192,
		-2187 / 6784,
		11 / 84,
		0
	],
	e: [
		5179 / 57600,
		0,
		7571 / 16695,
		393 / 640,
		-92097 / 339200,
		187 / 2100,
		1 / 40
	]
};
var defaultFriction = () => ({
	enabled: false,
	pin: .02,
	rail: .5,
	mesh: .5,
	coolingTime: 4,
	heatCapacity: .02
});
var Simulator = class {
	sys;
	/** The integrators. */
	stepper;
	/** The pull on a grabbed point. */
	pull;
	/** Friction and heating in a running simulation. */
	frictionHeat;
	/** The propellers' air in a running simulation. */
	propellers;
	/** Running the PID controllers. */
	pid;
	/** The motors of a running simulation. */
	motors;
	/** Ground contact in a running simulation. */
	contact;
	/** The slider end stops of a running simulation. */
	stops;
	q;
	qd;
	t = 0;
	/** Mass-proportional drag coefficient c (1/s): Q_drag = −c M q̇. */
	damping = 0;
	grab = null;
	/** Total force of the grab, spring pull plus damping (N). */
	appliedForce = [0, 0];
	friction = defaultFriction();
	/** Temperature rise (K) of every joint (derivation.joints order) and mesh (derivation.meshes order). */
	jointHeat;
	meshHeat;
	/** Total energy turned into heat by friction and by ground impacts (J). */
	dissipated = 0;
	/** Ground contact, or null for none. */
	ground = null;
	/** PID controllers driving motors, run once a step (see setControllers). */
	controllers = [];
	/** Impacts since the UI last emptied this (at most 64 kept), for sound. */
	events = [];
	/**
	* After each step, for sound: the fastest a rim rolls along the ground and slips on it, and
	* the fastest a joint scrapes along it (m/s).
	*/
	contactMotion = {
		rolling: 0,
		slip: 0,
		scrape: 0
	};
	/** Total work done by the motors (J). */
	motorWork = 0;
	/** Total work done by the air on the propellers (J): thrust, rotor drag and air torque. */
	airWork = 0;
	/** Each propeller's thrust along its axis n just now (N), by gear id. */
	thrust = /* @__PURE__ */ new Map();
	/** Current friction power (W) of every joint then every mesh. */
	power;
	/** @internal */ meshBuf;
	/** @internal */ n;
	nc;
	M;
	f;
	K;
	rhs;
	Phi;
	PhiQ;
	gam;
	/** @internal */ pos;
	/** @internal */ jac;
	JJt;
	mu;
	/** While set, every point force applied is also written here (see snapshot). */
	/** @internal */ capture = null;
	/** Joint ids by point index. */
	/** @internal */ pointIds;
	K2;
	r2;
	/** Ground-contact power dissipated at each stage of a step (W). */
	/** @internal */ stageContactPower = /* @__PURE__ */ new Float64Array(7);
	/** Motor power delivered at each stage (W). */
	stageMotorPower = /* @__PURE__ */ new Float64Array(7);
	/** Air power on the propellers at each stage (W). */
	/** @internal */ stageAirPower = /* @__PURE__ */ new Float64Array(7);
	/** How the equations are stepped (see INTEGRATORS), and the adaptive one's tolerance (relative and absolute). */
	integrator = "rk4";
	tolerance = 1e-6;
	adaptiveSteps = 0;
	constructor(sys) {
		this.sys = sys;
		const { n, nc } = sys;
		this.n = n;
		this.nc = nc;
		this.q = Float64Array.from(sys.derivation.coords.map((c) => c.initial));
		this.qd = new Float64Array(n);
		this.drawnQ = new Float64Array(n);
		this.M = new Float64Array(n * n);
		this.f = new Float64Array(n);
		this.K = new Float64Array((n + nc) * (n + nc));
		this.rhs = new Float64Array(n + nc);
		this.Phi = new Float64Array(nc);
		this.PhiQ = new Float64Array(nc * n);
		this.gam = new Float64Array(nc);
		this.pos = new Float64Array(2 * sys.pointIndex.size);
		this.jac = new Float64Array(2 * n * sys.pointIndex.size);
		this.JJt = new Float64Array(nc * nc);
		this.mu = new Float64Array(nc);
		const d = sys.derivation;
		this.jointHeat = new Float64Array(d.joints.length);
		this.meshHeat = new Float64Array(d.meshes.length);
		const ne = d.joints.length + d.meshes.length;
		this.power = new Float64Array(ne);
		this.meshBuf = new Float64Array(d.meshes.length * n);
		this.K2 = new Float64Array((n + nc) * (n + nc));
		this.r2 = new Float64Array(n + nc);
		this.pointIds = [];
		for (const [id, i] of sys.pointIndex) this.pointIds[i] = id;
		this.stops = new SliderStops(this);
		this.contact = new GroundContact(this);
		this.motors = new MotorDrive(this);
		this.pid = new Controllers(this);
		this.propellers = new Propellers(this);
		this.frictionHeat = new FrictionHeat(this);
		this.pull = new GrabSpring(this);
		this.stepper = new Stepper(this);
	}
	/** q̈ from M q̈ = f + Q, Φ_q q̈ = γ (Baumgarte-stabilised), solved as one KKT system. */
	accelerations(q, qd, out, stage = -1) {
		const { n, sys, M, f, rhs } = this;
		sys.mass(q, M);
		sys.force(q, qd, f);
		if (this.friction.enabled) this.frictionHeat.applyFriction(q, qd, f, stage >= 0 ? this.frictionHeat.stagePower[stage] : this.power);
		this.applyDamping(qd, f);
		this.softenStiffMotors(qd, f);
		this.pull.applyGrab(q, qd, f);
		this.propellers.applyPropellers(q, qd, f, stage);
		this.contact.applyContacts(q, qd, f, stage);
		this.stops.applyStops(q, qd, f, stage);
		if (stage >= 0) this.stageMotorPower[stage] = this.motorPower(qd);
		if (!this.solveKKT(q, qd, f, 1e-10) && !this.solveKKT(q, qd, f, 1e-6)) return false;
		for (let i = 0; i < n; i++) out[i] = rhs[i];
		return true;
	}
	/** Air drag, −c M q̇. (Plain loops here and below: this runs at every stage of every step.) */
	applyDamping(qd, f) {
		const { n, M } = this;
		for (let i = 0; i < n; i++) {
			let s = 0;
			for (let j = 0; j < n; j++) s += M[i * n + j] * qd[j];
			f[i] -= this.damping * s;
		}
	}
	/** A gear's turn rate in its motor's housing, ρ̇. */
	motorRate(k, qd) {
		let w = 0;
		for (const t of this.motors.motorParams[k].terms) w += t.k * qd[t.coord];
		return w;
	}
	/** A motor too stiff for the step: its torque as limitMotorDamping makes it (f has τ − b ρ̇). */
	softenStiffMotors(qd, f) {
		const motorParams = this.motors.motorParams;
		for (let k = 0; k < motorParams.length; k++) {
			if ((this.motors.motorStiff[k] ?? 1) >= 1) continue;
			const m = motorParams[k];
			const w = this.motorRate(k, qd);
			const d = this.motors.motorTorque(k, qd) - (this.sys.params[m.tau] - (m.b >= 0 ? this.sys.params[m.b] * w : 0));
			for (const t of m.terms) f[t.coord] += t.k * d;
		}
	}
	/** The power the motors put in, τ(ρ̇) ρ̇ (their torque is in f already, symbolically). */
	motorPower(qd) {
		let P = 0;
		for (let k = 0; k < this.motors.motorParams.length; k++) P += this.motors.motorTorque(k, qd) * this.motorRate(k, qd);
		return P;
	}
	/** Assemble [M Φ_qᵀ; Φ_q −εI] [q̈; −λ] = [f; γ̃] and solve it; the result is left in rhs. */
	solveKKT(q, qd, f, eps) {
		const { n, nc, sys, M, K, rhs } = this;
		const N = n + nc;
		K.fill(0);
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
			rhs[i] = f[i];
		}
		if (nc > 0) {
			const { Phi, PhiQ, gam } = this;
			sys.phi(q, Phi);
			sys.phiQ(q, PhiQ);
			sys.gamma(q, qd, gam);
			for (let k = 0; k < nc; k++) {
				let phiDot = 0;
				for (let j = 0; j < n; j++) {
					const v = PhiQ[k * n + j];
					K[(n + k) * N + j] = v;
					K[j * N + n + k] = v;
					phiDot += v * qd[j];
				}
				K[(n + k) * N + n + k] = -eps;
				rhs[n + k] = gam[k] - 20 * phiDot - 100 * Phi[k];
			}
		}
		return solveInPlace(K, rhs, N);
	}
	/** gᵀ A g: how readily the mechanism moves along g, A being the constrained inverse inertia. */
	/** @internal */ mobility(q, g) {
		const { n, nc, sys, M, K2: K, r2: r, PhiQ } = this;
		const N = n + nc;
		K.fill(0);
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
			r[i] = g[i];
		}
		if (nc > 0) {
			sys.phiQ(q, PhiQ);
			for (let k = 0; k < nc; k++) {
				for (let j = 0; j < n; j++) K[(n + k) * N + j] = K[j * N + n + k] = PhiQ[k * n + j];
				K[(n + k) * N + n + k] = -1e-10;
				r[n + k] = 0;
			}
		}
		if (!solveInPlace(K, r, N)) return 0;
		let w = 0;
		for (let i = 0; i < n; i++) w += g[i] * r[i];
		return w;
	}
	/**
	* Set the torque at rest of the motor on gear `gearId` while it runs (a lever moving): only
	* the parameter τ changes, so the state carries on. False if the gear has no running motor.
	*/
	setMotorTorque(gearId, tau) {
		const k = this.sys.derivation.motors.findIndex((m) => m.id === gearId);
		if (k < 0) return false;
		this.sys.params[this.motors.motorParams[k].tau] = tau;
		return true;
	}
	/** Current spin φ of every propeller's blades, keyed by its gear's id. */
	spinAngles(q = this.q) {
		return new Map(this.sys.derivation.propellers.map((pr) => [pr.id, pr.spin >= 0 ? q[pr.spin] : 0]));
	}
	/** @internal */ event(kind, speed, mass) {
		if (speed > 0 && this.events.length < 64) this.events.push({
			kind,
			speed,
			mass
		});
	}
	/** Each motor now, for sound: its gear's turn rate in its housing (rad/s), the torque it gives, and its torque at rest (N·m). */
	motorStates() {
		const { sys, qd } = this;
		return this.motors.motorParams.map((m, k) => {
			let w = 0;
			for (const t of m.terms) w += t.k * qd[t.coord];
			const tau = sys.params[m.tau];
			return {
				id: sys.derivation.motors[k].id,
				speed: w,
				torque: this.motors.motorTorque(k, qd),
				stall: Math.abs(tau)
			};
		});
	}
	/** Pitch-line speed of every gear and rack mesh now (m/s), in derivation.meshes order. */
	meshSpeeds() {
		const { n, sys, q, qd, meshBuf } = this;
		sys.meshGrads(q, meshBuf);
		return sys.derivation.meshes.map((_, k) => {
			let v = 0;
			for (let m = 0; m < n; m++) v += meshBuf[k * n + m] * qd[m];
			return v;
		});
	}
	/** The fastest any joint moves now (m/s). */
	maxJointSpeed() {
		const { n, sys, q, qd, jac } = this;
		sys.jacobians(q, jac);
		let best = 0;
		for (let i = 0; i < sys.pointIndex.size; i++) {
			let vx = 0;
			let vy = 0;
			for (let m = 0; m < n; m++) {
				vx += jac[i * 2 * n + m] * qd[m];
				vy += jac[i * 2 * n + n + m] * qd[m];
			}
			best = Math.max(best, Math.hypot(vx, vy));
		}
		return best;
	}
	/**
	* The accelerations q̈ at the current state and every load applied there (point forces and
	* slider-stop pushes), for working out the constraint forces (see forces.ts).
	*/
	snapshot() {
		const qdd = new Float64Array(this.n);
		this.capture = {
			points: [],
			stops: [],
			motors: this.motors.motorParams.map((_, k) => ({
				id: this.sys.derivation.motors[k].id,
				tau: this.motors.motorTorque(k, this.qd)
			}))
		};
		try {
			if (!this.accelerations(this.q, this.qd, qdd, -1)) qdd.fill(NaN);
		} finally {
			const loads = this.capture;
			this.capture = null;
			return {
				qdd,
				loads
			};
		}
	}
	/** Number of points touching the ground now. */
	contactCount() {
		return this.contact.contacts.reduce((k, c) => k + (c ? 1 : 0), this.contact.diskContacts.size);
	}
	/** One classical 4th-order Runge–Kutta step of size h on y = (q, q̇). */
	/**
	* Advance by h. Near the ground (a point touching it, or about to within the step) the step
	* is split into four, as contact forces switch on and off within a few milliseconds; into
	* eight for very dead impacts (ζ > 1), whose strong damping needs it for the energy budget.
	*/
	step(h) {
		this.motors.limitMotorDamping(h);
		if (this.controllers.length) this.pid.runControllers(h);
		const ground = !!this.ground && this.contact.nearGround(h);
		const stops = this.stops.updateStops(h);
		const parts = ground || stops ? this.deadImpact(ground, stops) ? 8 : 4 : 1;
		for (let k = 0; k < parts; k++) if (!this.stepper.rkStep(h / parts)) return false;
		return true;
	}
	/** Whether an impact near now is very dead (ζ > 1): on the ground, or at a slider's stop. */
	deadImpact(ground, stops) {
		if (ground && dampingRatio(this.ground.restitution) > 1) return true;
		return stops && this.sys.derivation.sliderStops.some((st) => dampingRatio(st.restitution) > 1);
	}
	/**
	* Set the PID controllers. Each one finds which way its motor moves its quantity here and
	* now (s = sign of rowᵀ A g, A the constrained inverse inertia, row = ∂y/∂q and g = ∂ρ/∂q the
	* motor's generalized-force direction); `carry` keeps the integral of controllers that were
	* running already (a parameter changed mid-run).
	*/
	setControllers(specs, carry = []) {
		this.controllers = specs.map((sp) => {
			const old = carry.find((c) => c.motor === sp.motor && c.sensor.quantity === sp.sensor.quantity);
			const c = {
				...sp,
				integral: old?.integral ?? 0,
				sign: 0,
				detected: 0,
				y: 0,
				e: 0,
				u: 0,
				prevY: null,
				dFilt: 0,
				lastAngle: old?.lastAngle ?? null
			};
			this.pid.applyDirection(c);
			return c;
		});
		this.pid.runControllers(0);
	}
	/** Change a controller's target, gains or direction while it runs (keeping its integral). */
	tuneController(motor, change) {
		const c = this.controllers.find((x) => x.motor === motor);
		if (!c) return;
		Object.assign(c, change);
		if (change.direction !== void 0) {
			const was = c.sign;
			this.pid.applyDirection(c);
			if (c.sign !== was) c.integral = 0;
		}
	}
	/** rowᵀ A g: how the quantity with gradient `row` accelerates under the generalized force g. */
	/** @internal */ response(q, g, row) {
		const { n, nc, sys, M, K2: K, r2: r, PhiQ } = this;
		const N = n + nc;
		sys.mass(q, M);
		K.fill(0);
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
			r[i] = g[i];
		}
		if (nc > 0) {
			sys.phiQ(q, PhiQ);
			for (let k = 0; k < nc; k++) {
				for (let j = 0; j < n; j++) K[(n + k) * N + j] = K[j * N + n + k] = PhiQ[k * n + j];
				K[(n + k) * N + n + k] = -1e-10;
				r[n + k] = 0;
			}
		}
		if (!solveInPlace(K, r, N)) return 0;
		let w = 0;
		for (let i = 0; i < n; i++) w += row[i] * r[i];
		return w;
	}
	/** After a step of h whose stages were weighted `w`: time, work and heat, then projection, contacts and stops. */
	/** @internal */ finishStep(h, w) {
		const { n } = this;
		const avg = (P) => w.reduce((s, x, k) => s + x * P[k], 0);
		this.t += h;
		this.motorWork += avg(this.stageMotorPower) * h;
		this.airWork += avg(this.stageAirPower) * h;
		this.frictionHeat.updateHeat(h, w);
		this.project();
		this.contact.updateContacts(h, w);
		this.stops.updateStops(h);
		for (let i = 0; i < n; i++) if (!Number.isFinite(this.q[i]) || !Number.isFinite(this.qd[i])) return false;
		return true;
	}
	/** Temperature rise (K) of every joint keyed by joint id, and of every gear or rack mesh keyed by mesh id. */
	heat() {
		const d = this.sys.derivation;
		const of = (kind) => new Map(d.meshes.flatMap((m, i) => m.kind === kind ? [[m.id, this.meshHeat[i]]] : []));
		return {
			joints: new Map(d.joints.map((j, i) => [j.id, this.jointHeat[i]])),
			meshes: of("gear"),
			racks: of("rack")
		};
	}
	/** Remove constraint drift: Newton-project q onto Φ = 0 and q̇ onto Φ_q q̇ = 0. */
	project() {
		const { n, nc, sys, Phi, PhiQ, mu, q, qd } = this;
		if (nc === 0) return;
		for (let iter = 0; iter < 3; iter++) {
			sys.phi(q, Phi);
			if (Phi.every((v) => Math.abs(v) < 1e-12)) break;
			sys.phiQ(q, PhiQ);
			mu.set(Phi);
			if (!this.solveJJt(mu)) break;
			this.subtractPhiQt(q);
		}
		sys.phiQ(q, PhiQ);
		for (let k = 0; k < nc; k++) {
			let s = 0;
			for (let j = 0; j < n; j++) s += PhiQ[k * n + j] * qd[j];
			mu[k] = s;
		}
		if (this.solveJJt(mu)) this.subtractPhiQt(qd);
	}
	/** Solve (Φ_q Φ_qᵀ + εI) μ = rhs in place (PhiQ filled). */
	solveJJt(rhs) {
		const { n, nc, PhiQ, JJt } = this;
		for (let a = 0; a < nc; a++) for (let b = 0; b < nc; b++) {
			let s = 0;
			for (let j = 0; j < n; j++) s += PhiQ[a * n + j] * PhiQ[b * n + j];
			JJt[a * nc + b] = s + (a === b ? 1e-12 : 0);
		}
		return solveInPlace(JJt, rhs, nc);
	}
	/** x −= Φ_qᵀ μ. */
	subtractPhiQt(x) {
		const { n, nc, PhiQ, mu } = this;
		for (let j = 0; j < n; j++) for (let k = 0; k < nc; k++) x[j] -= PhiQ[k * n + j] * mu[k];
	}
	/** Current joint positions keyed by joint id. */
	/** Position of one joint (cheaper than jointPositions when only one is needed). */
	jointPosition(id) {
		const i = this.sys.pointIndex.get(id);
		if (i === void 0) return null;
		this.sys.positions(this.q, this.pos);
		return [this.pos[2 * i], this.pos[2 * i + 1]];
	}
	/**
	* The state `ahead` s on from now, to draw a frame at its own time: q + q̇·ahead, for ahead less
	* than a step (the run lags the clock by up to a step; drawing the state as stepped would
	* move parts by a whole number of steps per frame, unevenly). Kept in a buffer of its own.
	*/
	drawnState(ahead) {
		const out = this.drawnQ;
		for (let i = 0; i < this.n; i++) out[i] = this.q[i] + this.qd[i] * ahead;
		return out;
	}
	drawnQ;
	jointPositions(q = this.q) {
		this.sys.positions(q, this.pos);
		const out = /* @__PURE__ */ new Map();
		for (const [id, i] of this.sys.pointIndex) out.set(id, [this.pos[2 * i], this.pos[2 * i + 1]]);
		return out;
	}
	/**
	* Added to V: the derivation leaves out V's constant terms, which differ between mechanisms,
	* so a simulation carried on with another one (bars broken) keeps E continuous with this.
	*/
	energyOffset = 0;
	/** T and V, V including the energy stored in ground contacts. */
	energy() {
		const e = this.sys.energy(this.q, this.qd);
		return {
			T: e.T,
			V: e.V + this.contact.contactEnergy() + this.energyOffset
		};
	}
	/** Current rotation of every gear, keyed by gear id. */
	gearAngles(q = this.q) {
		const out = new Float64Array(this.sys.gearIds.length);
		this.sys.gearAngles(q, out);
		return new Map(this.sys.gearIds.map((id, i) => [id, out[i]]));
	}
	/** Current turn of every motor housing since the drawing, keyed by its gear's id. */
	motorAngles(q = this.q) {
		const d = this.sys.derivation;
		const out = new Float64Array(d.motorAngles.length);
		this.sys.motorAngles(q, out);
		return new Map(d.motorAngles.map((m, i) => [m.id, out[i]]));
	}
	constraintError() {
		if (this.nc === 0) return 0;
		this.sys.phi(this.q, this.Phi);
		let e = 0;
		for (let k = 0; k < this.nc; k++) e = Math.max(e, Math.abs(this.Phi[k]));
		return e;
	}
};
// src/mechanics/run/RunCore.ts
/**
* A run's setup, without the page: a simulator built from a design and its derivation with the
* run's settings, its initial rates and PID controllers; resetting it to the start; and carrying
* its state into a new simulator when a setting changes or bars break. The app's session and the
* training engines both run through it, so a mechanism starts the same way in each.
*
* @module
*/
/** The ground's contact settings from the design, or null with no ground. */
function groundSettingsOf(d) {
	const g = d.ground;
	return g ? {
		points: g.points.map((p) => [p[0], p[1]]),
		restitution: g.restitution,
		friction: g.friction
	} : null;
}
/** The design's initial rates for a derivation's coordinates, or null when all are zero. */
function initialRatesOf(d, der) {
	if (!Object.values(d.initialRates ?? {}).some((v) => Math.abs(v) > 1e-12)) return null;
	return der.coords.map((c) => d.initialRates?.[c.sym] ?? 0);
}
/** A run of a design: its simulator, and how it starts again or carries on in a new one. */
var RunCore = class RunCore {
	design;
	derivation;
	settings;
	sim;
	/** The compiled equations, kept so a reset compiles nothing. */
	sys;
	/** The parameters as derived: commands (a motor's torque) change them while running; a reset puts them back. */
	params0;
	constructor(design, derivation, settings) {
		this.design = design;
		this.derivation = derivation;
		this.settings = settings;
		this.sys = new NumericSystem(derivation);
		this.params0 = Float64Array.from(this.sys.params);
		this.sim = this.fresh();
	}
	/** A run of a design, derived with the settings' gravity. */
	static derive(design, settings) {
		return new RunCore(design, deriveEquations(design, { gravity: settings.gravity }), settings);
	}
	/** Change the settings a run can change while it goes (air drag, friction). */
	setSettings(s) {
		Object.assign(this.settings, s);
		this.sim.damping = this.settings.damping;
		this.sim.friction = this.settings.friction;
	}
	/**
	* Back to the start: the drawing, at rest or at its initial rates, controllers new. `params`
	* sets parameters by symbol for this run (a mechanism varied for training), the rest as derived.
	*/
	reset(params) {
		this.sys.params.set(this.params0);
		if (params) this.derivation.params.forEach((p, i) => {
			if (params[p.sym] !== void 0) this.sys.params[i] = params[p.sym];
		});
		this.sim = this.fresh();
	}
	/** A simulator at the start of the run. */
	fresh() {
		const sim = new Simulator(this.sys);
		sim.damping = this.settings.damping;
		sim.friction = this.settings.friction;
		sim.ground = groundSettingsOf(this.design);
		const rates = initialRatesOf(this.design, this.derivation);
		if (rates) {
			rates.forEach((v, i) => sim.qd[i] = v);
			sim.project();
		}
		sim.setControllers(controllerSpecs(this.design));
		return sim;
	}
	/**
	* Carry on in a new simulator for a re-derived mechanism with the same coordinates (a setting
	* changed): the state, the energy budget, the controllers, and the heat where the topology is the same.
	*/
	rebuild(derivation) {
		const old = this.sim;
		this.derivation = derivation;
		this.sys = new NumericSystem(derivation);
		this.params0 = Float64Array.from(this.sys.params);
		const next = new Simulator(this.sys);
		next.q.set(old.q);
		next.qd.set(old.qd);
		next.t = old.t;
		next.damping = this.settings.damping;
		next.friction = this.settings.friction;
		next.ground = groundSettingsOf(this.design);
		next.motorWork = old.motorWork;
		next.airWork = old.airWork;
		next.setControllers(controllerSpecs(this.design), old.controllers);
		if (next.jointHeat.length === old.jointHeat.length && next.meshHeat.length === old.meshHeat.length) {
			next.jointHeat.set(old.jointHeat);
			next.meshHeat.set(old.meshHeat);
			next.dissipated = old.dissipated;
		}
		this.sim = next;
	}
	/**
	* Carry on with bars broken: the cut design's derivation, the state carried over to the pieces
	* (each continues the motion it had), the energy kept continuous. Null (and nothing changed)
	* if the state cannot be carried over; otherwise the new simulator.
	*/
	breakTo(design, derivation, cuts, pieces) {
		const old = this.sim;
		const sys = new NumericSystem(derivation);
		const next = new Simulator(sys);
		const st = transferState(old.sys, old.q, old.qd, sys, cuts, pieces);
		next.q.set(st.q);
		next.qd.set(st.qd);
		next.project();
		if (!(next.q.every(Number.isFinite) && next.qd.every(Number.isFinite))) return null;
		next.energyOffset = old.energy().V - next.energy().V;
		next.t = old.t;
		next.damping = this.settings.damping;
		next.friction = this.settings.friction;
		next.ground = groundSettingsOf(design);
		next.motorWork = old.motorWork;
		next.airWork = old.airWork;
		next.dissipated = old.dissipated;
		next.setControllers(controllerSpecs(design), old.controllers);
		const heatOf = new Map(old.sys.derivation.joints.map((j, i) => [j.id, old.jointHeat[i]]));
		next.sys.derivation.joints.forEach((j, i) => next.jointHeat[i] = heatOf.get(j.id) ?? 0);
		if (next.meshHeat.length === old.meshHeat.length) next.meshHeat.set(old.meshHeat);
		[this.design, this.derivation, this.sys, this.sim] = [
			design,
			derivation,
			sys,
			next
		];
		this.params0 = Float64Array.from(sys.params);
		return next;
	}
};
// src/mechanics/run/tables.ts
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
/** The derivation's equations as tables. */
function buildTables(d) {
	const n = d.coords.length;
	const varIndex = /* @__PURE__ */ new Map();
	d.coords.forEach((c, i) => varIndex.set(c.sym, i));
	d.coords.forEach((c, i) => varIndex.set(c.vel, n + i));
	d.params.forEach((p, i) => varIndex.set(p.sym, 2 * n + i));
	const atomIndex = /* @__PURE__ */ new Map();
	const kind = [];
	const argStart = [0];
	const argVar = [];
	const argCoef = [];
	const variable = (name) => {
		const v = varIndex.get(name);
		if (v === void 0) throw new Error(`equation tables: unbound symbol ${name}`);
		return v;
	};
	const atom = (key) => {
		const known = atomIndex.get(key);
		if (known !== void 0) return known;
		const a = atomOf(key);
		if (a.kind === "sym") {
			kind.push(0);
			argVar.push(variable(a.name));
			argCoef.push(1);
		} else {
			kind.push(a.kind === "sin" ? 1 : 2);
			for (const [name, c] of a.arg) {
				argVar.push(variable(name));
				argCoef.push(c);
			}
		}
		argStart.push(argVar.length);
		atomIndex.set(key, kind.length - 1);
		return kind.length - 1;
	};
	const table = (polys) => {
		const outStart = [0];
		const termCoef = [];
		const factorStart = [0];
		const factorAtom = [];
		const factorPow = [];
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
		return {
			outStart: Uint32Array.from(outStart),
			termCoef: Float64Array.from(termCoef),
			factorStart: Uint32Array.from(factorStart),
			factorAtom: Uint32Array.from(factorAtom),
			factorPow: Uint32Array.from(factorPow)
		};
	};
	const sets = Object.fromEntries(Object.entries(equationSets(d)).map(([name, polys]) => [name, table(polys)]));
	return {
		atoms: {
			kind: Uint8Array.from(kind),
			argStart: Uint32Array.from(argStart),
			argVar: Uint32Array.from(argVar),
			argCoef: Float64Array.from(argCoef)
		},
		sets
	};
}
// src/mechanics/run/package.ts
/**
* A mechanism package: everything an engine outside the app needs to run a design as the app
* does: the design, the run's settings, the derived equations as tables, what the force elements
* and PID controllers need, the initial state, and each chip's manifest and wiring. Written as a
* `.llpkg` file: an uncompressed zip of `package.json` and `.npy` arrays (npz.ts), with a
* fingerprint that detects any difference.
*
* @module
*/
/** The package format's name and version. */
var PACKAGE_FORMAT = "linkage-lab-package";
/** A copy of a value with its polynomials (and maps of them) left out: the JSON an engine needs. */
function withoutPolys(x) {
	if (x instanceof Poly) return void 0;
	if (x instanceof Map) return void 0;
	if (Array.isArray(x)) {
		const out = x.map(withoutPolys);
		return out.every((v) => v === void 0) && x.length ? void 0 : out;
	}
	if (x && typeof x === "object") {
		const out = {};
		for (const [k, v] of Object.entries(x)) {
			const w = withoutPolys(v);
			if (w !== void 0) out[k] = w;
		}
		return out;
	}
	return x;
}
/**
* Package a design with its settings: derived as the app derives it (or from a derivation of it
* already made, with the same gravity), started as the app starts it.
*/
function buildPackage(design, settings, derivation) {
	const core = derivation ? new RunCore(design, derivation, settings) : RunCore.derive(design, settings);
	const d = core.derivation;
	const chips = (design.chips ?? []).map((c) => ({
		manifest: manifestOf(design, c),
		anchor: chipAnchor(design, c),
		wires: (design.wires ?? []).filter((w) => w.chip === c.id).map((w) => ({
			id: w.id,
			length: w.length,
			end: wireEndAnchor(design, w)
		}))
	}));
	const pkg = {
		format: PACKAGE_FORMAT,
		version: 1,
		fingerprint: "",
		design: JSON.parse(JSON.stringify(design)),
		settings: JSON.parse(JSON.stringify(settings)),
		derivation: withoutPolys(d),
		controllers: controllerSpecs(design),
		initial: {
			q: [...core.sim.q],
			qd: [...core.sim.qd]
		},
		chips,
		tables: buildTables(d)
	};
	pkg.fingerprint = fingerprintOf(pkg);
	return pkg;
}
/** The package's arrays, by name in the file. */
function arraysOf(t) {
	const out = {};
	for (const [k, v] of Object.entries(t.atoms)) out[`atoms.${k}`] = v;
	for (const [set, tab] of Object.entries(t.sets)) for (const [k, v] of Object.entries(tab)) out[`sets.${set}.${k}`] = v;
	return out;
}
/** The header: everything but the arrays and the fingerprint. */
function headerOf(p) {
	const { tables, fingerprint: _, ...rest } = p;
	return {
		...rest,
		sets: Object.keys(tables.sets)
	};
}
/** A package's fingerprint: of its header (without the fingerprint), then its arrays in name order. */
function fingerprintOf(p) {
	const arrays = arraysOf(p.tables);
	return fnv1a64([new TextEncoder().encode(JSON.stringify(headerOf(p))), ...Object.keys(arrays).sort().map((k) => new Uint8Array(arrays[k].buffer, arrays[k].byteOffset, arrays[k].byteLength))]);
}
/** A package as `.llpkg` bytes. */
function packPackage(p) {
	return writeNpz(arraysOf(p.tables), { package: {
		...headerOf(p),
		fingerprint: p.fingerprint
	} });
}
/** A package from `.llpkg` bytes; throws if it is not one, or its fingerprint does not match its content. */
async function unpackPackage(bytes) {
	const { arrays, json } = await readNpz(bytes);
	const head = json.get("package");
	if (head?.format !== "linkage-lab-package") throw new Error("not a Linkage Lab mechanism package");
	if (head.version !== 1) throw new Error(`mechanism package version ${head.version}; this reads version 1`);
	const get = (name) => {
		const a = arrays.get(name);
		if (!a) throw new Error(`mechanism package: ${name} is missing`);
		return a.data;
	};
	const tables = {
		atoms: {
			kind: get("atoms.kind"),
			argStart: get("atoms.argStart"),
			argVar: get("atoms.argVar"),
			argCoef: get("atoms.argCoef")
		},
		sets: Object.fromEntries(head.sets.map((set) => [set, {
			outStart: get(`sets.${set}.outStart`),
			termCoef: get(`sets.${set}.termCoef`),
			factorStart: get(`sets.${set}.factorStart`),
			factorAtom: get(`sets.${set}.factorAtom`),
			factorPow: get(`sets.${set}.factorPow`)
		}]))
	};
	const { sets: _, ...rest } = head;
	const pkg = {
		...rest,
		tables
	};
	if (fingerprintOf(pkg) !== pkg.fingerprint) throw new Error("mechanism package: its fingerprint does not match its content (changed or damaged)");
	return pkg;
}
// src/programs/PolicyNetwork.ts
/** A policy, ready to evaluate. */
var PolicyNetwork = class PolicyNetwork {
	doc;
	mean;
	scale;
	hidden;
	out;
	buffers;
	constructor(doc, mean, scale, hidden, out, buffers) {
		this.doc = doc;
		this.mean = mean;
		this.scale = scale;
		this.hidden = hidden;
		this.out = out;
		this.buffers = buffers;
	}
	/** A policy from its policy.json and .npz bytes; throws saying what is wrong. */
	static async read(json, npz) {
		const doc = JSON.parse(new TextDecoder().decode(json));
		if (doc.format !== "linkage-lab-policy") throw new Error("not a Linkage Lab policy (its .json)");
		if (doc.version !== 1) throw new Error(`policy version ${doc.version}; this reads version 1`);
		const { arrays } = await readNpz(npz);
		const get = (k) => {
			const a = arrays.get(k);
			if (!a) throw new Error(`the policy's .npz has no ${k}`);
			return a;
		};
		const layer = (w, b) => {
			const W = get(w);
			return {
				w: Float64Array.from(W.data),
				b: Float64Array.from(get(b).data),
				outputs: W.shape[0],
				inputs: W.shape[1]
			};
		};
		const hidden = Array.from({ length: doc.network.hidden }, (_, i) => layer(`w${i}`, `b${i}`));
		const out = layer("w_out", "b_out");
		const mean = Float64Array.from(get("obs_mean").data);
		const v = get("obs_var").data;
		const scale = Float64Array.from(v, (x) => 1 / Math.sqrt(x + doc.normalisation.epsilon));
		if (mean.length !== doc.observations.length || (hidden[0]?.inputs ?? out.inputs) !== mean.length || out.outputs !== doc.actions.length) throw new Error("the policy’s arrays do not fit what it says it observes and commands");
		const widest = Math.max(mean.length, out.outputs, ...hidden.map((l) => l.outputs));
		return new PolicyNetwork(doc, mean, scale, hidden, out, [new Float64Array(widest), new Float64Array(widest)]);
	}
	/** Commands (in their units) for observations (the policy's fields, in order), into `out`. */
	act(obs, out) {
		let [x, y] = this.buffers;
		const { clip } = this.doc.normalisation;
		for (let i = 0; i < this.mean.length; i++) x[i] = Math.max(-clip, Math.min(clip, (obs[i] - this.mean[i]) * this.scale[i]));
		const relu = this.doc.network.activation === "relu";
		for (const l of this.hidden) {
			for (let o = 0; o < l.outputs; o++) {
				let s = l.b[o];
				for (let i = 0; i < l.inputs; i++) s += l.w[o * l.inputs + i] * x[i];
				y[o] = relu ? Math.max(0, s) : Math.tanh(s);
			}
			[x, y] = [y, x];
		}
		const l = this.out;
		for (let o = 0; o < l.outputs; o++) {
			let s = l.b[o];
			for (let i = 0; i < l.inputs; i++) s += l.w[o * l.inputs + i] * x[i];
			const a = this.doc.squash === "tanh" ? Math.tanh(s) : Math.max(-1, Math.min(1, s));
			const { low, high } = this.doc.actions[o];
			out[o] = low + (a + 1) * .5 * (high - low);
		}
	}
	/**
	* How it plugs into a chip: per observation, the chip's read topic and field index; per action,
	* the chip's write topic index. Throws saying what the chip lacks.
	*/
	bind(m) {
		const reads = m.topics.filter((t) => t.dir === "in");
		const writes = m.topics.filter((t) => t.dir === "out");
		return {
			obs: this.doc.observations.map((o) => {
				const k = reads.findIndex((t) => t.name === o.topic);
				const f = k >= 0 ? reads[k].fields.indexOf(o.field) : -1;
				if (f < 0) throw new Error(`chip C${m.chip + 1} reads no ${o.topic} ${o.field}, which this policy observes`);
				return [k, f];
			}),
			actions: this.doc.actions.map((a) => {
				const k = writes.findIndex((t) => t.name === a.topic);
				if (k < 0) throw new Error(`chip C${m.chip + 1} publishes no ${a.topic}, which this policy commands`);
				return k;
			})
		};
	}
};
/** What a file holds: a design (from a design file, a project, or bare), and the project if it is one. */
function readFile$1(data) {
	if (!data || typeof data !== "object") return null;
	const o = data;
	if (o.format === "linkage-lab-project" && o.design) return {
		design: o.design,
		project: o
	};
	if (o.format === "linkage-lab-design" && o.design) return {
		design: o.design,
		project: null
	};
	if (Array.isArray(o.points) && Array.isArray(o.links)) return {
		design: o,
		project: null
	};
	return null;
}
// src/headless/commands.ts
/**
* The headless app's commands (see main.ts), given what they read and write so tests can run
* them: the examples, an example's design, exporting a package, a policy's commands, serving the
* engine.
*
* @module
*/
var USAGE = "usage: headless.mjs examples | export (<file.json> | --example NAME) <out.llpkg> [--gravity g] [--damping c] [--step h] [--integrator name] [--tolerance x] [--friction on|off] | serve\n";
/** The value after a flag, if given. */
function flag(args, name) {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : void 0;
}
/** A Simulation block control saved as a number (a text box's string), else the fallback. */
function controlNumber(c, id, fallback) {
	const v = Number(c[id]);
	return typeof c[id] === "string" && Number.isFinite(v) ? v : fallback;
}
/** Friction as the project saved it (off with the app's coefficients if none), `--friction on|off` over it. */
function frictionOf(c, args) {
	const num = (id, fallback) => controlNumber(c, id, fallback);
	const f = flag(args, "--friction");
	return {
		...defaultFriction(),
		enabled: f !== void 0 ? f === "on" : c.friction === true,
		pin: num("fpin", .02),
		mesh: num("fmesh", .5),
		rail: num("frail", .5),
		coolingTime: num("fcool", 4)
	};
}
function integratorOf(c, args) {
	const integrator = flag(args, "--integrator") ?? (typeof c.integrator === "string" ? c.integrator : "rk4");
	if (!(integrator in INTEGRATORS)) throw new Error(`no integrator ${integrator} (${Object.keys(INTEGRATORS).join(", ")})`);
	return integrator;
}
/**
* The settings a run is packaged with: a project's Simulation block as saved (its controls, by id),
* else the app's defaults; a flag given overrides each.
*/
function packageSettings(project, args) {
	const c = project?.controls ?? {};
	const value = (name, id, fallback) => Number(flag(args, name) ?? controlNumber(c, id, fallback));
	return {
		gravity: Number(flag(args, "--gravity") ?? (c.gravity === false ? 0 : 9.81)),
		damping: value("--damping", "damping", 0),
		friction: frictionOf(c, args),
		integrator: integratorOf(c, args),
		step: value("--step", "step-size", .001),
		tolerance: value("--tolerance", "tolerance", 1e-6)
	};
}
/** An example by its name, or the first whose name contains it (any case). */
function example(name) {
	const p = presets.find((x) => x.name === name) ?? presets.find((x) => x.name.toLowerCase().includes(name.toLowerCase()));
	if (!p) throw new Error(`no example named ${name} (see: examples)`);
	return p.build();
}
/** What `export` packages and where to: an example, or a design or project file (with its settings). */
async function exportSource(args, io) {
	const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
	const name = flag(args, "--example");
	if (name !== void 0) return {
		design: example(name),
		project: null,
		out: positional[0]
	};
	const [file, out] = positional;
	if (!file) throw new Error("export: give a design or project file, or --example NAME");
	const read = readFile$1(JSON.parse(await io.readText(file)));
	const design = read && normaliseDesign(read.design);
	if (!design) throw new Error(`${file} is not a Linkage Lab design or project`);
	return {
		design,
		project: read.project ?? null,
		out
	};
}
async function exportPackage(args, io) {
	const { design, project, out } = await exportSource(args, io);
	if (!out) throw new Error("export: give the package file to write (…/name.llpkg)");
	const pkg = buildPackage(design, packageSettings(project, args));
	const bytes = packPackage(pkg);
	await io.writeBytes(out, bytes);
	io.err(`wrote ${out}: ${(bytes.length / 1024).toFixed(0)} KB, fingerprint ${pkg.fingerprint}, chips ${pkg.chips.length}\n`);
}
/** A policy's commands for rows of observations, as a chip computes them. */
async function policyCommands([json, npz, obs], io) {
	const net = await PolicyNetwork.read(await io.readBytes(json), await io.readBytes(npz));
	const rows = JSON.parse(obs).map((o) => {
		const a = new Float64Array(net.doc.actions.length);
		net.act(o, a);
		return [...a];
	});
	io.out(`${JSON.stringify(rows)}\n`);
}
var COMMANDS = {
	examples: (_, io) => presets.forEach((p) => io.out(`${p.name}\n`)),
	design: (args, io) => {
		const p = presets.find((x) => x.name === args[0]);
		if (!p) throw new Error(`no example named ${args[0]} (see: examples)`);
		io.out(`${JSON.stringify(p.build())}\n`);
	},
	export: exportPackage,
	policy: policyCommands,
	serve: (_, io) => io.serve()
};
/** Runs a command; the exit code (2: no such command, its usage given). */
async function runCommand(cmd, args, io) {
	const run = cmd === void 0 ? void 0 : COMMANDS[cmd];
	if (!run) {
		io.err(USAGE);
		return 2;
	}
	await run(args, io);
	return 0;
}
// src/mechanics/chips/ChipIO.ts
/**
* Between chips and the simulation: each chip's readings (motor states, PID controller states,
* parts' states, in its manifest's order) from the simulator's state, and its commands applied as
* motor torques and PID targets. A snapped wire brings nothing and carries nothing: a motor whose
* wire snaps, or whose chip's program stops with an error, goes to zero torque; a PID controller
* keeps the last target it was given.
*
* @module
*/
/** A field of a part's state, as a quantity the sensors read. */
var FIELD_QUANTITY = {
	x: "x",
	y: "y",
	theta: "angle",
	vx: "vx",
	vy: "vy",
	omega: "omega",
	spin: "spin"
};
var NONE$2 = [];
/** Reads chips' inputs from a simulation and applies their outputs to it. */
var ChipIO = class {
	ports = /* @__PURE__ */ new Map();
	sim;
	sensors;
	/** Where each motor's turn in its housing was at the start (coordinate values), by gear. */
	motorStart = /* @__PURE__ */ new Map();
	constructor(design, sim, chips) {
		this.rebind(design, sim, chips);
	}
	/** Bind to a new simulator (a rebuild, bars broken, a new episode); angles keep unwrapping where they were. */
	rebind(design, sim, chips) {
		const unwrapsOf = /* @__PURE__ */ new Map();
		for (const p of this.ports.values()) for (const r of p.reads) if (r.kind === "body") unwrapsOf.set(r.wire, r.unwraps);
		this.sim = sim;
		this.sensors = new Sensors(sim);
		const der = sim.sys.derivation;
		this.motorStart = new Map(der.motors.map((m) => [m.id, m.terms.reduce((a, t) => a + t.k * der.coords[t.coord].initial, 0)]));
		this.ports = new Map(chips.map((chip) => {
			const manifest = manifestOf(design, chip);
			const wires = new Map((design.wires ?? []).map((w) => [w.id, w]));
			const reads = readTopics(manifest).flatMap((t) => {
				const w = wires.get(t.wire);
				if (w.to.kind === "motor") return [{
					kind: "motor",
					wire: w.id,
					gear: w.to.gear
				}];
				if (w.to.kind === "pid") return [{
					kind: "pid",
					wire: w.id,
					gear: w.to.gear
				}];
				const body = w.to.body;
				const specs = t.fields.map((f) => sensorSpecOf(design, body, FIELD_QUANTITY[f]));
				return [{
					kind: "body",
					wire: w.id,
					specs,
					unwraps: unwrapsOf.get(w.id) ?? t.fields.map(() => ({ lastAngle: null }))
				}];
			});
			const writes = writeTopics(manifest).map((t) => {
				const w = wires.get(t.wire);
				const gear = w.to.gear;
				return w.to.kind === "motor" ? {
					kind: "motor",
					wire: w.id,
					gear,
					max: Math.abs(design.gears.find((g) => g.id === gear)?.motor?.torque ?? 0)
				} : {
					kind: "pid",
					wire: w.id,
					gear
				};
			});
			const inputs = {
				t: 0,
				read: readTopics(manifest).map((t) => new Float64Array(t.fields.length)),
				snapped: NONE$2
			};
			const names = new Map((design.wires ?? []).filter((w) => w.chip === chip.id).map((w) => [w.id, wireName(design, w)]));
			return [chip.id, {
				manifest,
				reads,
				writes,
				inputs,
				names
			}];
		}));
	}
	/** Unwrap angles afresh (a new episode: no turns carried over from the last). */
	forgetAngles() {
		for (const p of this.ports.values()) for (const r of p.reads) if (r.kind === "body") for (const u of r.unwraps) u.lastAngle = null;
	}
	/** A chip's manifest. */
	manifest(chip) {
		return this.ports.get(chip)?.manifest;
	}
	/** A wire's name among its chip's topics. */
	wireName(chip, wire) {
		return this.ports.get(chip)?.names.get(wire) ?? `wire_${wire}`;
	}
	/** Evaluate the state once for the reads of a tick. */
	prepare() {
		this.sensors.prepare(this.sim.q);
	}
	/**
	* A chip's readings now (after `prepare`), into its reused inputs: NaN where its wire has snapped.
	* `snapped` lists its wires' names that snapped since its last tick.
	*/
	read(chip, snappedWires, snapped) {
		const p = this.ports.get(chip);
		p.inputs.t = this.sim.t;
		p.inputs.snapped = snapped;
		p.reads.forEach((r, i) => {
			const out = p.inputs.read[i];
			if (snappedWires.has(r.wire)) out.fill(NaN);
			else if (r.kind === "motor") this.readMotor(r.gear, out);
			else if (r.kind === "pid") this.readPid(r.gear, out);
			else for (let f = 0; f < r.specs.length; f++) out[f] = r.specs[f] ? this.sensors.read(r.specs[f], this.sim.qd, r.unwraps[f]).value : 0;
		});
		return p.inputs;
	}
	/** A motor's turn since the run started, its rate and its torque (zeros for a motor that cannot turn). */
	readMotor(gear, out) {
		const sim = this.sim;
		const k = sim.sys.derivation.motors.findIndex((m) => m.id === gear);
		if (k < 0) {
			out.fill(0);
			return;
		}
		let pos = -(this.motorStart.get(gear) ?? 0);
		let vel = 0;
		for (const t of sim.sys.derivation.motors[k].terms) {
			pos += t.k * sim.q[t.coord];
			vel += t.k * sim.qd[t.coord];
		}
		[out[0], out[1], out[2]] = [
			pos,
			vel,
			sim.motors.motorTorque(k, sim.qd)
		];
	}
	/** A PID controller's measurement, target and error (in SI) and output (zeros for one without a sensor). */
	readPid(gear, out) {
		const c = this.sim.controllers.find((x) => x.motor === gear);
		if (!c) {
			out.fill(0);
			return;
		}
		const k = QUANTITY_SCALE[c.sensor.quantity];
		[out[0], out[1], out[2], out[3]] = [
			c.y / k,
			c.target / k,
			c.e / k,
			c.u
		];
	}
	/** Apply a chip's commands (NaN: none), except along snapped wires. */
	apply(chip, out, snappedWires) {
		const p = this.ports.get(chip);
		if (!p) return;
		for (let i = 0; i < p.writes.length; i++) {
			const v = out.write[i];
			const w = p.writes[i];
			if (!Number.isFinite(v) || snappedWires.has(w.wire)) continue;
			if (w.kind === "motor") this.sim.setMotorTorque(w.gear, Math.max(-w.max, Math.min(w.max, v)));
			else {
				const c = this.sim.controllers.find((x) => x.motor === w.gear);
				if (c) c.target = v * QUANTITY_SCALE[c.sensor.quantity];
			}
		}
	}
	/** Wires cut off (snapped): a motor along one goes to zero torque; a PID controller keeps its target. */
	cutOff(wires) {
		for (const p of this.ports.values()) for (const w of p.writes) if (w.kind === "motor" && wires.includes(w.wire)) this.sim.setMotorTorque(w.gear, 0);
	}
	/** A chip's program stopped: what it drives is cut off. */
	cutOffChip(chip) {
		const p = this.ports.get(chip);
		if (p) this.cutOff(p.writes.map((w) => w.wire));
	}
};
// src/mechanics/chips/WireMonitor.ts
var NONE$1 = [];
/** The wires of a run: their stretch, and which have snapped. */
var WireMonitor = class {
	/** Wires that have snapped this run, by id. */
	snapped = /* @__PURE__ */ new Set();
	wires = [];
	/** Stretch of each wire at the last check, in `wires` order. */
	ratio = /* @__PURE__ */ new Float64Array(0);
	sim;
	drawn = /* @__PURE__ */ new Map();
	pos = /* @__PURE__ */ new Float64Array(0);
	gears = /* @__PURE__ */ new Float64Array(0);
	housings = /* @__PURE__ */ new Float64Array(0);
	gearSlot = /* @__PURE__ */ new Map();
	housingSlot = /* @__PURE__ */ new Map();
	xy = /* @__PURE__ */ new Float64Array(4);
	pose = {
		x: (id) => this.coord(id, 0),
		y: (id) => this.coord(id, 1),
		gearAngle: (id) => this.gears[this.gearSlot.get(id) ?? -1] ?? 0,
		motorAngle: (id) => this.housings[this.housingSlot.get(id) ?? -1] ?? 0
	};
	constructor(design, sim) {
		this.rebind(design, sim);
	}
	/** Whether the design has any wires to watch. */
	get empty() {
		return this.wires.length === 0;
	}
	/** Follow a new simulator (a rebuild, or bars broken): the wires snapped so far stay snapped. */
	rebind(design, sim) {
		this.drawn = new Map(design.points.map((p) => [p.id, p]));
		this.sim = sim;
		this.wires = (design.wires ?? []).flatMap((w) => {
			const c = design.chips?.find((x) => x.id === w.chip);
			const chip = c && chipAnchor(design, c);
			const end = wireEndAnchor(design, w);
			return chip && end ? [{
				id: w.id,
				chip,
				end,
				length: w.length
			}] : [];
		});
		this.ratio = new Float64Array(this.wires.length);
		const sys = sim.sys;
		this.pos = new Float64Array(2 * sys.pointIndex.size);
		this.gears = new Float64Array(sys.gearIds.length);
		this.gearSlot = new Map(sys.gearIds.map((id, i) => [id, i]));
		this.housings = new Float64Array(sys.derivation.motorAngles.length);
		this.housingSlot = new Map(sys.derivation.motorAngles.map((m, i) => [m.id, i]));
	}
	/** Measure every intact wire at the simulator's state; the ids of those that snapped now. */
	check() {
		if (!this.wires.length) return NONE$1;
		const sys = this.sim.sys;
		sys.positions(this.sim.q, this.pos);
		if (this.gears.length) sys.gearAngles(this.sim.q, this.gears);
		if (this.housings.length) sys.motorAngles(this.sim.q, this.housings);
		let out = null;
		for (let i = 0; i < this.wires.length; i++) {
			const w = this.wires[i];
			if (this.snapped.has(w.id)) {
				this.ratio[i] = Infinity;
				continue;
			}
			placeAnchor(w.chip, this.pose, this.xy, 0);
			placeAnchor(w.end, this.pose, this.xy, 2);
			const r = Math.hypot(this.xy[2] - this.xy[0], this.xy[3] - this.xy[1]) / Math.max(w.length, 1e-9);
			this.ratio[i] = r;
			if (r > 1) {
				this.snapped.add(w.id);
				this.ratio[i] = Infinity;
				(out ??= []).push(w.id);
			}
		}
		return out ?? NONE$1;
	}
	/** A wire's distance over its length at the last check: Infinity once snapped, NaN if not watched. */
	stretch(id) {
		if (this.snapped.has(id)) return Infinity;
		const i = this.wires.findIndex((w) => w.id === id);
		return i < 0 ? NaN : this.ratio[i];
	}
	/** A joint's coordinate now: from the simulator, or as drawn for a joint it does not move. */
	coord(id, axis) {
		const i = this.sim.sys.pointIndex.get(id);
		if (i !== void 0) return this.pos[2 * i + axis];
		const p = this.drawn.get(id);
		return p ? axis === 0 ? p.x : p.y : 0;
	}
};
// src/mechanics/chips/ChipBank.ts
var NONE = [];
var isPromise = (x) => typeof x?.then === "function";
/** The chips of a run. */
var ChipBank = class {
	design;
	sim;
	runtime;
	programs;
	seed;
	wires;
	io;
	statusOf = /* @__PURE__ */ new Map();
	/** Each running chip's next tick (s of simulated time). */
	next = /* @__PURE__ */ new Map();
	/** Per chip, its wires' names that snapped since its last tick. */
	snappedSince = /* @__PURE__ */ new Map();
	/** Per chip, the keys pressed and released since its last tick. */
	keysSince = /* @__PURE__ */ new Map();
	listeners = [];
	loaded = false;
	loading = null;
	pending = null;
	disposed = false;
	/** Counts restarts: an answer to a tick from before the latest restart is ignored. */
	epoch = 0;
	constructor(design, sim, runtime, programs, seed = 0) {
		this.design = design;
		this.sim = sim;
		this.runtime = runtime;
		this.programs = programs;
		this.seed = seed;
		this.wires = new WireMonitor(design, sim);
		this.io = new ChipIO(design, sim, this.chips());
		for (const c of design.chips ?? []) this.statusOf.set(c.id, this.programmed(c) ? "loading" : "idle");
	}
	/** A chip's manifest. */
	manifest(chip) {
		return this.io.manifest(chip);
	}
	status(chip) {
		return this.statusOf.get(chip) ?? "idle";
	}
	on(f) {
		this.listeners.push(f);
	}
	/** Follow a new simulator (a rebuild, or bars broken): programs, snapped wires and ticks carry on. */
	rebind(design, sim) {
		[this.design, this.sim] = [design, sim];
		this.wires.rebind(design, sim);
		this.io.rebind(design, sim, this.chips());
	}
	/**
	* Start over on a fresh simulator (a training episode): wires whole, programs reset, every
	* running chip ticking again from the start.
	*/
	restart(design, sim) {
		this.epoch++;
		this.pending = null;
		this.wires.snapped.clear();
		this.snappedSince.clear();
		this.keysSince.clear();
		this.rebind(design, sim);
		this.io.forgetAngles();
		for (const [id, s] of this.statusOf) if (s === "crashed") this.setStatus(id, "running");
		for (const id of this.next.keys()) this.next.set(id, sim.t);
		return this.runtime?.reset();
	}
	/** A key pressed or released: every running chip has it at its next tick. */
	key(e) {
		for (const id of this.next.keys()) {
			if (this.statusOf.get(id) !== "running") continue;
			const list = this.keysSince.get(id) ?? [];
			list.push(e);
			this.keysSince.set(id, list);
		}
	}
	/** Stop answering: a reply still on its way is dropped. */
	dispose() {
		this.disposed = true;
		this.listeners.length = 0;
	}
	before(sim, h) {
		const snapped = this.wires.check();
		if (snapped.length) this.snap(snapped);
		if (!this.runtime || !this.programs.size) return true;
		if (this.pending) return this.pending;
		const loading = this.loaded ? null : this.load();
		if (loading) return loading;
		const due = [...this.next].filter(([id, t]) => this.statusOf.get(id) === "running" && sim.t + h / 2 >= t).map(([id]) => id);
		if (!due.length) return true;
		const r = this.runtime.tick(this.inputsFor(due));
		if (isPromise(r)) return this.awaitTick(r, due, h);
		this.finish(r, due, h);
		return true;
	}
	/** The due chips' readings, with the wires snapped and keys pressed since their last tick (then forgotten). */
	inputsFor(due) {
		this.io.prepare();
		const inputs = /* @__PURE__ */ new Map();
		for (const id of due) {
			const keys = this.keysSince.get(id);
			inputs.set(id, {
				...this.io.read(id, this.wires.snapped, this.snappedSince.get(id) ?? NONE),
				...keys ? { keys } : {}
			});
			this.snappedSince.delete(id);
			this.keysSince.delete(id);
		}
		return inputs;
	}
	/** A tick answered later: applied when it comes, unless the run was reset or disposed meanwhile; a failure crashes the chips. */
	awaitTick(r, ticked, h) {
		const epoch = this.epoch;
		const current = () => !this.disposed && epoch === this.epoch;
		this.pending = r.then((res) => {
			if (!current()) return;
			this.pending = null;
			this.finish(res, ticked, h);
		}, (err) => {
			if (!current()) return;
			this.pending = null;
			const stuck = err?.stuck === true;
			for (const id of ticked) this.crash({
				chip: id,
				message: String(err instanceof Error ? err.message : err),
				traceback: "",
				...stuck ? { stuck } : {}
			});
		});
		return this.pending;
	}
	/** Load the programs; null once loaded (synchronously), else the promise of it. */
	load() {
		if (this.loading) return this.loading;
		const chips = this.chips().filter((c) => this.programmed(c));
		const list = chips.map((c) => ({
			manifest: this.io.manifest(c.id),
			program: this.programs.get(c.id)
		}));
		const ready = () => {
			this.loaded = true;
			for (const c of chips) {
				this.setStatus(c.id, "running");
				this.next.set(c.id, this.sim.t);
			}
		};
		try {
			const r = this.runtime.load(list, this.seed);
			if (!isPromise(r)) {
				ready();
				return null;
			}
			this.loading = r.then(ready, (err) => this.failedToLoad(chips, err));
			return this.loading;
		} catch (err) {
			this.failedToLoad(chips, err);
			return null;
		}
	}
	failedToLoad(chips, err) {
		this.loaded = true;
		for (const c of chips) this.crash({
			chip: c.id,
			message: `Its program could not be loaded: ${err instanceof Error ? err.message : String(err)}`,
			traceback: ""
		});
	}
	/** Apply what the chips said at a tick, and set their next ticks. */
	finish(res, ticked, h) {
		for (const id of ticked.filter((x) => this.statusOf.get(x) === "running")) {
			const out = res.outputs.get(id);
			if (out) this.io.apply(id, out, this.wires.snapped);
			this.scheduleNext(id, h);
		}
		for (const log of res.logs) this.emit({
			kind: "log",
			log
		});
		for (const graph of res.graphs ?? []) this.emit({
			kind: "graph",
			graph
		});
		for (const e of res.errors) this.crash(e);
	}
	/** A chip's next tick: a whole number of steps on at its rate, after now (a big step queues none up behind it). */
	scheduleNext(id, h) {
		const chip = this.design.chips?.find((c) => c.id === id);
		const period = Math.max(1, Math.round(1 / ((chip?.rateHz ?? 100) * h))) * h;
		let t = this.next.get(id) + period;
		while (t <= this.sim.t + h / 2) t += period;
		this.next.set(id, t);
	}
	/** A chip's program stopped with an error: what it drives is cut off. */
	crash(error) {
		if (this.statusOf.get(error.chip) === "crashed") return;
		this.io.cutOffChip(error.chip);
		this.setStatus(error.chip, "crashed");
		this.emit({
			kind: "error",
			error
		});
	}
	/** Wires that just snapped: cut off what they drive, and tell their chips at their next tick. */
	snap(wires) {
		this.io.cutOff(wires);
		for (const id of wires) {
			const w = this.design.wires?.find((x) => x.id === id);
			if (!w) continue;
			const list = this.snappedSince.get(w.chip) ?? [];
			list.push(this.io.wireName(w.chip, id));
			this.snappedSince.set(w.chip, list);
		}
		this.emit({
			kind: "wire-snapped",
			wires
		});
	}
	setStatus(chip, status) {
		this.statusOf.set(chip, status);
		this.emit({
			kind: "status",
			chip,
			status
		});
	}
	emit(e) {
		for (const f of this.listeners) f(e);
	}
	/** The design's chips. */
	chips() {
		return this.design.chips ?? [];
	}
	/** Whether a chip has a program to run. */
	programmed(c) {
		return this.programs.has(c.id);
	}
};
// src/headless/AgentRuntime.ts
/** The runtime of a chip whose program is an agent's actions. */
var AgentRuntime = class {
	chip;
	/** The chip's readings at the tick the run waits at (ChipIO's arrays: copy before the next tick). */
	inputs = null;
	answer = null;
	constructor(chip) {
		this.chip = chip;
	}
	/** Whether the run is waiting for an action. */
	get waiting() {
		return this.answer !== null;
	}
	load() {}
	tick(inputs) {
		this.inputs = inputs.get(this.chip) ?? null;
		return new Promise((resolve) => this.answer = resolve);
	}
	/** The action for the tick the run waits at: the chip's commands, in its manifest's order (NaN: none). */
	act(write) {
		const answer = this.answer;
		this.answer = null;
		answer?.({
			outputs: /* @__PURE__ */ new Map([[this.chip, { write }]]),
			logs: [],
			errors: []
		});
	}
	/** A new episode: an action still awaited is never given. */
	reset() {
		this.answer = null;
		this.inputs = null;
	}
	dispose() {
		this.reset();
	}
};
// src/headless/probes.ts
/** Reads a list of probes from a run. */
var ProbeReader = class {
	probes;
	specs;
	unwraps;
	sensors = null;
	constructor(design, probes) {
		this.probes = probes;
		this.specs = probes.map((p) => p.kind === "quantity" ? sensorSpecOf(design, p.body, p.quantity) : null);
		this.unwraps = probes.map(() => ({ lastAngle: null }));
	}
	get size() {
		return this.probes.length;
	}
	/** Read from a new simulator (a new episode): angles unwrap afresh. */
	bind(sim) {
		this.sensors = new Sensors(sim);
		for (const u of this.unwraps) u.lastAngle = null;
	}
	/** The probes' values now into out[k…]. A snapped wire's stretch is Infinity; a part not moving reads 0. */
	read(sim, bank, out, k) {
		const now = {
			sim,
			bank,
			prepared: false,
			energy: null
		};
		for (let i = 0; i < this.probes.length; i++) out[k + i] = this.value(i, now);
	}
	/** One probe's value, preparing the sensors or working out the energy the first time a probe needs them. */
	value(i, now) {
		const p = this.probes[i];
		const { sim } = now;
		switch (p.kind) {
			case "quantity": return this.quantity(i, now);
			case "energy": {
				const e = now.energy ??= sim.energy();
				return p.which === "T" ? e.T : p.which === "V" ? e.V : e.T + e.V;
			}
			case "contacts": return sim.contactCount();
			case "stretch": {
				const r = now.bank.wires.stretch(p.wire);
				return Number.isNaN(r) ? 0 : r;
			}
			default: return sim.t;
		}
	}
	quantity(i, now) {
		const spec = this.specs[i];
		if (!spec) return 0;
		if (!now.prepared) {
			this.sensors.prepare(now.sim.q);
			now.prepared = true;
		}
		return this.sensors.read(spec, now.sim.qd, this.unwraps[i]).value;
	}
};
/** A training environment. */
var HeadlessEnv = class {
	design;
	settings;
	options;
	core;
	bank;
	agent;
	probes;
	/** The chip's readings at the tick the run waits at: its read topics' fields, concatenated in manifest order. */
	obs;
	/** The probes' values at that tick. */
	probe;
	/** Bits: FLAG_FAILED, FLAG_SNAPPED, for the last reset or step. */
	flags = 0;
	readSize;
	writeSize;
	pending = null;
	failed = false;
	constructor(design, derivation, settings, options) {
		this.design = design;
		this.settings = settings;
		this.options = options;
		if (!design.chips?.some((c) => c.id === options.chip)) throw new Error(`the design has no chip ${options.chip + 1}`);
		this.core = new RunCore(design, derivation, settings);
		this.agent = new AgentRuntime(options.chip);
		this.bank = new ChipBank(design, this.core.sim, this.agent, /* @__PURE__ */ new Map([[options.chip, {
			source: "",
			attachments: []
		}]]), options.seed ?? 0);
		this.bank.on((e) => {
			if (e.kind === "wire-snapped") this.flags |= 2;
		});
		const m = this.bank.manifest(options.chip);
		this.readSize = readTopics(m).reduce((a, t) => a + t.fields.length, 0);
		this.writeSize = writeTopics(m).length;
		this.obs = new Float64Array(this.readSize);
		this.probes = new ProbeReader(design, options.probes);
		this.probe = new Float64Array(this.probes.size);
		this.probes.bind(this.core.sim);
	}
	/** Simulated time (s). */
	get t() {
		return this.core.sim.t;
	}
	/**
	* Start an episode: the drawing, with parameters set by symbol (a varied mechanism) and initial
	* rates set by coordinate symbol (the rest as the design has them), run to the chip's first tick.
	*/
	async reset(params, rates) {
		this.core.reset(params);
		const sim = this.core.sim;
		if (rates && Object.keys(rates).length) {
			this.core.derivation.coords.forEach((c, i) => {
				if (rates[c.sym] !== void 0) sim.qd[i] = rates[c.sym];
			});
			sim.project();
		}
		sim.integrator = this.settings.integrator;
		sim.tolerance = this.settings.tolerance;
		this.probes.bind(sim);
		this.failed = false;
		this.flags = 0;
		this.pending = null;
		await this.bank.restart(this.design, sim);
		await this.run();
	}
	/** Give the chip its commands for this tick (its write topics, manifest order; NaN: none), and run to its next tick. */
	async step(write) {
		this.flags = this.failed ? 1 : 0;
		if (this.failed) return;
		this.agent.act(write);
		if (this.pending) await this.pending;
		this.pending = null;
		await this.run();
	}
	/** Step until the run waits at the chip's next tick (or the solver fails), then read the observation and probes. */
	async run() {
		const sim = this.core.sim;
		const h = this.settings.step;
		this.pending = null;
		for (;;) {
			const open = this.bank.before(sim, h);
			if (open !== true) {
				if (this.agent.waiting) {
					this.pending = open;
					break;
				}
				await open;
				continue;
			}
			if (!sim.step(h) || !sim.qd.every(Number.isFinite)) {
				this.failed = true;
				this.flags |= 1;
				break;
			}
		}
		const read = this.agent.inputs?.read ?? [];
		let k = 0;
		for (const r of read) for (let i = 0; i < r.length; i++) this.obs[k++] = r[i];
		this.probes.read(sim, this.bank, this.probe, 0);
	}
};
// src/headless/EngineServer.ts
/**
* The Node engine's side of training: environments of one mechanism package, driven by requests
* from Python over a byte stream (the process's standard input and output).
*
* **Frames.** A request is a little-endian u32 length (of what follows), a u8 operation and its
* payload; a reply is the same with a u8 status (0 done, 1 error, its payload the message).
*
* | Op | Request payload | Reply payload |
* |---|---|---|
* | 1 OPEN | JSON: `{ package: path, chip, envs, seed, probes, params, rates }` | JSON: sizes, manifest, the fields read and topics written, parameters, coordinates, step and period |
* | 2 RESET | u32 count, then per environment: u32 index, f64 × params, f64 × rates (NaN: as designed) | a block per environment reset, in order |
* | 3 STEP | f64 × (environments × writeSize): every environment's commands | a block per environment |
* | 4 STATE | u32 index | JSON: the environment's frame (t, q, q̇, q̈, loads, energies), as `History` records it |
* | 5 CLOSE | — | — |
*
* A block is f64 × (2 + readSize + probeSize): the time, the flags (1 the solver failed, 2 a wire
* snapped), the observation, the probes.
*
* @module
*/
var OP = {
	OPEN: 1,
	RESET: 2,
	STEP: 3,
	STATE: 4,
	CLOSE: 5
};
var enc = new TextEncoder();
var dec = new TextDecoder();
/** A package file's bytes: given, or read from disk (Node only). */
async function packageBytes(p) {
	if (typeof p !== "string") return p;
	const fs = await import("node:fs/promises");
	return new Uint8Array(await fs.readFile(p));
}
/** Environments of one package, answering engine requests. */
var EngineServer = class {
	envs = [];
	params = [];
	rates = [];
	pkg = null;
	/** Answer one request: its reply payload; throws with what went wrong. */
	async handle(op, payload) {
		switch (op) {
			case OP.OPEN: return enc.encode(JSON.stringify(await this.open(JSON.parse(dec.decode(payload)))));
			case OP.RESET: return this.reset(payload);
			case OP.STEP: return this.step(payload);
			case OP.STATE: return enc.encode(JSON.stringify(this.state(new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true))));
			case OP.CLOSE:
				this.envs = [];
				return /* @__PURE__ */ new Uint8Array(0);
			default: throw new Error(`unknown engine operation ${op}`);
		}
	}
	/**
	* Open environments of a package. The design is derived again here and packaged again: the
	* fingerprint must match, so the engine runs exactly the physics the package was made with.
	*/
	async open(req) {
		const pkg = await unpackPackage(await packageBytes(req.package));
		const der = deriveEquations(pkg.design, { gravity: pkg.settings.gravity });
		if (buildPackage(pkg.design, pkg.settings, der).fingerprint !== pkg.fingerprint) throw new Error("this package was made by a different version of the physics than this engine runs: export it again from this version of the app");
		const n = Math.max(1, Math.floor(req.envs));
		this.pkg = pkg;
		this.params = req.params ?? [];
		this.rates = req.rates ?? [];
		for (const s of this.params) if (!der.params.some((p) => p.sym === s)) throw new Error(`the mechanism has no parameter ${s}`);
		for (const s of this.rates) if (!der.coords.some((c) => c.sym === s)) throw new Error(`the mechanism has no coordinate ${s}`);
		this.envs = Array.from({ length: n }, (_, i) => new HeadlessEnv(pkg.design, der, pkg.settings, {
			chip: req.chip,
			probes: req.probes ?? [],
			seed: (req.seed ?? 0) + i
		}));
		const e = this.envs[0];
		const m = e.bank.manifest(req.chip);
		const chip = pkg.design.chips.find((c) => c.id === req.chip);
		const period = Math.max(1, Math.round(1 / (chip.rateHz * pkg.settings.step))) * pkg.settings.step;
		return {
			fingerprint: pkg.fingerprint,
			manifest: m,
			readSize: e.readSize,
			writeSize: e.writeSize,
			probeSize: e.probe.length,
			reads: readTopics(m).flatMap((t) => t.fields.map((f) => ({
				topic: t.name,
				field: f
			}))),
			writes: writeTopics(m).map((t) => t.name),
			params: der.params.map((p) => ({
				sym: p.sym,
				value: p.value,
				unit: p.unit
			})),
			coords: der.coords.map((c) => c.sym),
			step: pkg.settings.step,
			period
		};
	}
	block(e, out, k) {
		out[k] = e.t;
		out[k + 1] = e.flags;
		out.set(e.obs, k + 2);
		out.set(e.probe, k + 2 + e.readSize);
	}
	get blockSize() {
		const e = this.envs[0];
		return 2 + e.readSize + e.probe.length;
	}
	async reset(payload) {
		const b = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
		const count = b.getUint32(0, true);
		const out = new Float64Array(count * this.blockSize);
		let p = 4;
		for (let r = 0; r < count; r++) {
			const i = b.getUint32(p, true);
			p += 4;
			const read = (names) => {
				const o = {};
				for (const name of names) {
					const v = b.getFloat64(p, true);
					p += 8;
					if (!Number.isNaN(v)) o[name] = v;
				}
				return o;
			};
			const params = read(this.params);
			const rates = read(this.rates);
			const e = this.env(i);
			await e.reset(params, rates);
			this.block(e, out, r * this.blockSize);
		}
		return new Uint8Array(out.buffer);
	}
	async step(payload) {
		const w = this.envs[0].writeSize;
		if (payload.byteLength !== this.envs.length * w * 8) throw new Error(`STEP wants ${this.envs.length * w} commands, got ${payload.byteLength / 8}`);
		const all = new Float64Array(payload.slice().buffer);
		const out = new Float64Array(this.envs.length * this.blockSize);
		for (let i = 0; i < this.envs.length; i++) {
			const e = this.envs[i];
			await e.step(all.subarray(i * w, (i + 1) * w).slice());
			this.block(e, out, i * this.blockSize);
		}
		return new Uint8Array(out.buffer);
	}
	/** An environment's state as `History` records a frame (for recording episodes). */
	state(i) {
		const sim = this.env(i).core.sim;
		const snap = sim.snapshot();
		const { T, V } = sim.energy();
		return {
			t: sim.t,
			q: [...sim.q],
			qd: [...sim.qd],
			qdd: [...snap.qdd],
			loads: snap.loads,
			e: T + V,
			w: sim.dissipated,
			wm: sim.motorWork,
			wa: sim.airWork,
			phi: sim.constraintError()
		};
	}
	env(i) {
		const e = this.envs[i];
		if (!e) throw new Error(`no environment ${i} (open ${this.envs.length})`);
		return e;
	}
	/** The package opened, if any. */
	get opened() {
		return this.pkg;
	}
};
/**
* Serve requests from a stream of frames until CLOSE or the stream ends; write replies with
* `write`. One request at a time, in order.
*/
async function serveFrames(chunks, write, server = new EngineServer()) {
	let buf = /* @__PURE__ */ new Uint8Array(0);
	const reply = (status, payload) => {
		const out = new Uint8Array(5 + payload.length);
		new DataView(out.buffer).setUint32(0, 1 + payload.length, true);
		out[4] = status;
		out.set(payload, 5);
		write(out);
	};
	for await (const chunk of chunks) {
		const next = new Uint8Array(buf.length + chunk.length);
		next.set(buf);
		next.set(chunk, buf.length);
		buf = next;
		while (buf.length >= 4) {
			const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
			if (buf.length < 4 + len) break;
			const op = buf[4];
			const payload = buf.slice(5, 4 + len);
			buf = buf.slice(4 + len);
			try {
				reply(0, await server.handle(op, payload));
			} catch (e) {
				reply(1, enc.encode(e instanceof Error ? e.message : String(e)));
			}
			if (op === OP.CLOSE) return;
		}
	}
}
// src/headless/main.ts
/**
* Linkage Lab without the page, in Node: built into `dist/headless.mjs` (`npm run build`).
*
* - `node dist/headless.mjs examples`: the examples' names.
* - `node dist/headless.mjs design NAME`: an example's design, as JSON (to build packages from in tests).
* - `node dist/headless.mjs export <design or project .json | --example NAME> <out.llpkg> [--gravity m/s²] [--damping 1/s] [--step s] [--integrator NAME] [--tolerance x] [--friction on|off]`:
*   package a design for training, as the app's Export package does: a project with the Simulation
*   block's settings it was saved with (gravity, air drag, integrator, step, tolerance, friction),
*   each flag given overriding its setting; a design or an example with the app's defaults.
* - `node dist/headless.mjs serve`: the training engine, over standard input and output (EngineServer.ts).
* - `node dist/headless.mjs policy NAME.json NAME.npz '[[obs…], …]'`: a policy's commands for observations, as a chip computes
*   them (JSON on standard output), to check the app's evaluation against Python's.
*
* @module
*/
runCommand(process.argv[2], process.argv.slice(3), {
	readText: (path) => readFile(path, "utf8"),
	readBytes: (path) => readFile(path),
	writeBytes: (path, data) => writeFile(path, data),
	out: (text) => process.stdout.write(text),
	err: (text) => process.stderr.write(text),
	serve: () => {
		console.log = console.info = console.warn = (...a) => process.stderr.write(`${a.join(" ")}\n`);
		return serveFrames(process.stdin, (b) => process.stdout.write(b));
	}
}).then((code) => process.exitCode = code, (e) => {
	process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
	process.exitCode = 1;
});
export {};
