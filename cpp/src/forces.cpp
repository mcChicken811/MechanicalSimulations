// What the simulator adds to the equations' forces, and the adaptive integrator: friction
// (simulate/FrictionHeat.ts), propellers (Propellers.ts), ground contact (GroundContact.ts),
// slider end stops (SliderStops.ts), RK45 (Stepper.ts). As in engine.cpp, each function names the
// TypeScript it follows and keeps its arithmetic in the same order.
#include <algorithm>
#include <cmath>
#include <limits>
#include <set>

#include "linkage/engine.hpp"

namespace linkage {

namespace {

constexpr double PI = 3.141592653589793;
constexpr double CONTACT_OMEGA = 250;  // rad/s (mechanics/simulate.ts)
constexpr double PEAK_REACH = 0.05;  // m
constexpr double MAX_ZETA = 4;
const double INF = std::numeric_limits<double>::infinity();

// Math.round, for the non-negative numbers it is used on here (ties go up)
double jsRound(double x) {
  double r = std::floor(x);
  return x - r >= 0.5 ? r + 1 : r;
}

// clampedRestitution: the unit contact δ'' = −max(0, δ + 2ζδ') from δ' = 1 until δ = 0
double clampedRestitution(double zeta) {
  const double dt = 2e-3;
  auto acc = [&](double d, double v) { return -std::max(0.0, d + 2 * zeta * v); };
  double d = 0, v = 1;
  for (int i = 0; i < 20000; i++) {
    double k1v = acc(d, v);
    double k2v = acc(d + (dt / 2) * v, v + (dt / 2) * k1v);
    double k3v = acc(d + (dt / 2) * (v + (dt / 2) * k1v), v + (dt / 2) * k2v);
    double k4v = acc(d + dt * (v + (dt / 2) * k2v), v + dt * k3v);
    d += (dt / 6) * (v + 2 * (v + (dt / 2) * k1v) + 2 * (v + (dt / 2) * k2v) + (v + dt * k3v));
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    if (d <= 0) return std::max(0.0, -v);
  }
  return 0;
}

// Dormand–Prince 5(4) (mechanics/simulate.ts DOPRI)
const std::vector<std::vector<double>> DOPRI_A = {
    {},
    {1.0 / 5},
    {3.0 / 40, 9.0 / 40},
    {44.0 / 45, -56.0 / 15, 32.0 / 9},
    {19372.0 / 6561, -25360.0 / 2187, 64448.0 / 6561, -212.0 / 729},
    {9017.0 / 3168, -355.0 / 33, 46732.0 / 5247, 49.0 / 176, -5103.0 / 18656},
    {35.0 / 384, 0, 500.0 / 1113, 125.0 / 192, -2187.0 / 6784, 11.0 / 84},
};
const std::vector<double> DOPRI_B = {35.0 / 384, 0, 500.0 / 1113, 125.0 / 192, -2187.0 / 6784, 11.0 / 84, 0};
const std::vector<double> DOPRI_E = {5179.0 / 57600, 0, 7571.0 / 16695, 393.0 / 640, -92097.0 / 339200, 187.0 / 2100, 1.0 / 40};

long long featureKey(int disk, bool vertex, int i) { return ((long long)disk << 32) | ((long long)vertex << 31) | (unsigned)i; }

}  // namespace

double jsHypot(double a, double b) {
  if (std::isinf(a) || std::isinf(b)) return INF;
  if (std::isnan(a) || std::isnan(b)) return std::numeric_limits<double>::quiet_NaN();
  double x = std::fabs(a), y = std::fabs(b);
  double max = x > y ? x : y;
  if (max == 0) return 0;
  double sum = 0, compensation = 0;
  for (double v : {x, y}) {
    double n = v / max;
    double summand = n * n - compensation;
    double preliminary = sum + summand;
    compensation = (preliminary - sum) - summand;
    sum = preliminary;
  }
  return std::sqrt(sum) * max;
}

// dampingRatio: by bisection on clampedRestitution, e rounded to 0.001
double dampingRatio(double e) {
  double key = jsRound(std::min(std::max(e, 0.0), 1.0) * 1000) / 1000;
  double lo = 0, hi = MAX_ZETA;
  if (clampedRestitution(hi) >= key) return hi;
  for (int i = 0; i < 40; i++) {
    double mid = (lo + hi) / 2;
    if (clampedRestitution(mid) > key) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---- the terrain (mechanics/simulate.ts Terrain; GroundContact.terrainPeaks) ----

void Terrain::build(const std::vector<double>& x, const std::vector<double>& y) {
  xs = x;
  ys = y;
  s0 = {0};
  for (size_t i = 1; i < xs.size(); i++) s0.push_back(s0[i - 1] + jsHypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const double far = 1e6;
  size_t last = xs.size() - 1;
  auto piece = [](double x0, double y0, double x1, double y1, double s) {
    double L = jsHypot(x1 - x0, y1 - y0);
    if (L == 0) L = 1e-12;
    double tx = (x1 - x0) / L, ty = (y1 - y0) / L;
    return Segment{x0, y0, x1, y1, tx, ty, -ty, tx, L, s};
  };
  segs = {piece(xs[0] - far, ys[0], xs[0], ys[0], -far)};
  for (size_t i = 0; i < last; i++) segs.push_back(piece(xs[i], ys[i], xs[i + 1], ys[i + 1], s0[i]));
  segs.push_back(piece(xs[last], ys[last], xs[last] + far, ys[last], s0[last]));
  auto slope = [&](long i) {
    if (i < 0 || i >= (long)xs.size() - 1) return 0.0;
    double dx = xs[i + 1] - xs[i];
    return (ys[i + 1] - ys[i]) / (dx == 0 ? 1e-9 : dx);
  };
  peaks.clear();
  for (size_t i = 0; i < xs.size(); i++)
    if (slope((long)i - 1) - slope((long)i) > 1e-3) peaks.emplace_back(xs[i], ys[i]);
}

void Terrain::at(double x, double& x0, double& y0, double& tx, double& ty, double& nx, double& ny, double& s) const {
  size_t last = xs.size() - 1;
  if (x <= xs[0] || x >= xs[last]) {
    size_t e = x <= xs[0] ? 0 : last;
    x0 = xs[e];
    y0 = ys[e];
    tx = 1, ty = 0, nx = 0, ny = 1;
    s = x <= xs[0] ? 0 : s0[last];
    return;
  }
  size_t lo = 0, hi = last;
  while (hi - lo > 1) {
    size_t mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  double dx = xs[hi] - xs[lo], dy = ys[hi] - ys[lo];
  double L = jsHypot(dx, dy);
  if (L == 0) L = 1;
  x0 = xs[lo];
  y0 = ys[lo];
  tx = dx / L;
  ty = dy / L;
  nx = -dy / L;
  ny = dx / L;
  s = s0[lo];
}

// ---- Simulator.mobility: gᵀ A g, with M as accelerations last filled it ----

double Simulator::mobility(const double* x, const double* g) {
  int N = n + nc;
  std::fill(K2.begin(), K2.end(), 0.0);
  for (int i = 0; i < n; i++) {
    for (int j = 0; j < n; j++) K2[i * N + j] = M[i * n + j];
    r2[i] = g[i];
  }
  if (nc > 0) {
    sys.eval("phiQ", x, nullptr, PhiQ.data());
    for (int k = 0; k < nc; k++) {
      for (int j = 0; j < n; j++) K2[(n + k) * N + j] = K2[j * N + n + k] = PhiQ[k * n + j];
      K2[(n + k) * N + n + k] = -1e-10;
      r2[n + k] = 0;
    }
  }
  // (linalg.ts solveInPlace, as engine.cpp's)
  std::vector<double>& A = K2;
  std::vector<double>& b = r2;
  for (int k = 0; k < N; k++) {
    int piv = k;
    double max = std::fabs(A[k * N + k]);
    for (int i = k + 1; i < N; i++) {
      double v = std::fabs(A[i * N + k]);
      if (v > max) {
        max = v;
        piv = i;
      }
    }
    if (max < 1e-14) return 0;
    if (piv != k) {
      for (int j = 0; j < N; j++) std::swap(A[k * N + j], A[piv * N + j]);
      std::swap(b[k], b[piv]);
    }
    double akk = A[k * N + k];
    for (int i = k + 1; i < N; i++) {
      double factor = A[i * N + k] / akk;
      if (factor == 0) continue;
      for (int j = k; j < N; j++) A[i * N + j] -= factor * A[k * N + j];
      b[i] -= factor * b[k];
    }
  }
  for (int i = N - 1; i >= 0; i--) {
    double s = b[i];
    for (int j = i + 1; j < N; j++) s -= A[i * N + j] * b[j];
    b[i] = s / A[i * N + i];
  }
  double w = 0;
  for (int i = 0; i < n; i++) w += g[i] * b[i];
  return w;
}

// ---- friction (FrictionHeat.applyFriction, updateHeat) ----

void Simulator::applyFriction(const double* x, const double* v, double* force, double* out) {
  const Friction& fr = cfg.friction;
  sys.eval("pos", x, nullptr, pos.data());
  sys.eval("jac", x, nullptr, jac.data());
  auto dot = [&](const std::vector<double>& g) {
    double s = 0;
    for (int m = 0; m < n; m++) s += g[m] * v[m];
    return s;
  };
  for (size_t ji = 0; ji < cfg.joints.size(); ji++) {
    const JointBodies& jt = cfg.joints[ji];
    double P = 0;
    int ij = jt.point;
    size_t nb = 0;
    for (auto& bar : jt.bars) {
      int ia = bar.first, ib = bar.second;
      double dx = pos[2 * ib] - pos[2 * ia];
      double dy = pos[2 * ib + 1] - pos[2 * ia + 1];
      double L2 = dx * dx + dy * dy;
      if (L2 == 0) L2 = 1e-12;
      std::vector<double>& g = bodyGrad[nb++];
      for (int m = 0; m < n; m++) {
        double ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
        double ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
        g[m] = (dx * ddy - dy * ddx) / L2;
      }
    }
    for (int k : jt.gears) {
      std::vector<double>& g = bodyGrad[nb++];
      std::fill(g.begin(), g.end(), 0.0);
      if (k >= 0) g[k] = 1;
    }
    if (jt.ground) {
      std::fill(bodyGrad[nb].begin(), bodyGrad[nb].end(), 0.0);
      nb++;
    }
    if (fr.pin > 0)
      for (size_t a = 0; a < nb; a++)
        for (size_t b = a + 1; b < nb; b++) {
          const std::vector<double>& ga = bodyGrad[a];
          const std::vector<double>& gb = bodyGrad[b];
          double w = 0;
          for (int m = 0; m < n; m++) w += (ga[m] - gb[m]) * v[m];
          P += fr.pin * w * w;
          for (int m = 0; m < n; m++) force[m] -= fr.pin * w * (ga[m] - gb[m]);
        }
    if (jt.hasRail && fr.rail > 0) {
      std::vector<double>& g = bodyGrad[0];
      double c = std::cos(jt.rail), sn = std::sin(jt.rail);
      for (int m = 0; m < n; m++) g[m] = c * jac[ij * 2 * n + m] + sn * jac[ij * 2 * n + n + m];
      double sp = dot(g);
      P += fr.rail * sp * sp;
      for (int m = 0; m < n; m++) force[m] -= fr.rail * sp * g[m];
    }
    out[ji] = P;
  }
  if (cfg.meshes) {
    sys.eval("meshGrads", x, nullptr, meshBuf.data());
    size_t nj = cfg.joints.size();
    for (int mi = 0; mi < cfg.meshes; mi++) {
      const double* g = &meshBuf[mi * n];
      double sp = 0;
      for (int m = 0; m < n; m++) sp += g[m] * v[m];
      out[nj + mi] = fr.mesh * sp * sp;
      for (int m = 0; m < n; m++) force[m] -= fr.mesh * sp * g[m];
    }
  }
}

// the friction power averaged over the stages, as dissipated heat (the temperatures are the app's display only)
void Simulator::updateHeat(double h, const std::vector<double>& w) {
  for (size_t e = 0; e < power.size(); e++) {
    double P = 0;
    if (cfg.friction.on)
      for (size_t k = 0; k < w.size(); k++) P = P + w[k] * stagePower[k][e];
    power[e] = P;
    dissipated += P * h;
  }
}

// ---- propellers (Propellers.applyPropellers) ----

void Simulator::applyPropellers(const double* x, const double* v, double* force, int stage) {
  if (stage >= 0) stageAirPower[stage] = 0;
  if (cfg.propellers.empty()) return;
  sys.eval("pos", x, nullptr, pos.data());
  sys.eval("jac", x, nullptr, jac.data());
  if (!propGears.empty()) sys.eval("gearAngles", x, nullptr, propGears.data());
  double P = 0;
  for (auto& pr : cfg.propellers) {
    int i = pr.center;
    if (i < 0) continue;
    double th = pr.angle0 + (pr.hub >= 0 ? propGears[pr.hub] : 0);
    double ex = std::cos(th), ey = std::sin(th);
    double nx = -ey, ny = ex;
    double vx = 0, vy = 0;
    for (int m = 0; m < n; m++) {
      vx += jac[i * 2 * n + m] * v[m];
      vy += jac[i * 2 * n + n + m] * v[m];
    }
    double w = pr.spin >= 0 ? v[pr.spin] : 0;
    double rev = w / (2 * PI);
    double D = 2 * pr.radius;
    double D3 = D * D * D;
    double T = pr.hand * pr.rho * D3 * D * pr.ct * rev * std::fabs(rev) - pr.rho * D3 * (pr.ct / pr.j0) * std::fabs(rev) * (vx * nx + vy * ny);
    double H = -pr.rho * D3 * pr.ch * std::fabs(rev) * (vx * ex + vy * ey);
    double Q = -pr.rho * D3 * D * D * pr.cq * rev * std::fabs(rev);
    double Fx = T * nx + H * ex;
    double Fy = T * ny + H * ey;
    for (int m = 0; m < n; m++) force[m] += jac[i * 2 * n + m] * Fx + jac[i * 2 * n + n + m] * Fy;
    if (capture) captured.push_back({1, pos[2 * i], pos[2 * i + 1], 2, pr.id, Fx, Fy});
    if (pr.spin >= 0) force[pr.spin] += Q;
    P += Fx * vx + Fy * vy + Q * w;
  }
  if (stage >= 0) stageAirPower[stage] = P;
}

// ---- ground contact (GroundContact.ts) ----

// contactGeometry: Jn, Jt of a joint; its gap above the ground (returned) and position along it
double Simulator::contactGeometry(int i, double& along, double& nx, double& ny, double& tx, double& ty) {
  double px = pos[2 * i], py = pos[2 * i + 1];
  double x0, y0, s;
  cfg.ground.terrain.at(px, x0, y0, tx, ty, nx, ny, s);
  for (int m = 0; m < n; m++) {
    double jx = jac[i * 2 * n + m];
    double jy = jac[i * 2 * n + n + m];
    Jn[m] = nx * jx + ny * jy;
    Jt[m] = tx * jx + ty * jy;
  }
  along = s + tx * (px - x0) + ty * (py - y0);
  return nx * (px - x0) + ny * (py - y0);
}

// diskFeatures: where rim k touches the terrain, or is within margin of it (pos filled)
void Simulator::diskFeatures(int k, double margin, std::vector<Feature>& out) {
  out.clear();
  const Disk& dk = cfg.disks[k];
  double R = dk.radius;
  double cx = pos[2 * dk.point], cy = pos[2 * dk.point + 1];
  double reach = R + margin;
  const auto& segs = cfg.ground.terrain.segs;
  for (size_t i = 0; i < segs.size(); i++) {
    const Segment& sg = segs[i];
    if (cx < std::min(sg.x0, sg.x1) - reach || cx > std::max(sg.x0, sg.x1) + reach) continue;
    double rx = cx - sg.x0, ry = cy - sg.y0;
    double u = rx * sg.tx + ry * sg.ty;
    double h = rx * sg.nx + ry * sg.ny;
    if (u > 0 && u < sg.L && h > 0 && h < reach) out.push_back({featureKey(k, false, (int)i), h - R, sg.nx, sg.ny, sg.s + u});
    if (i + 1 >= segs.size()) continue;
    const Segment& next = segs[i + 1];
    double vx = cx - sg.x1, vy = cy - sg.y1;
    if (vx * sg.tx + vy * sg.ty < 0 || vx * next.tx + vy * next.ty > 0) continue;
    double dist = jsHypot(vx, vy);
    if (dist > 1e-9 && dist < reach) out.push_back({featureKey(k, true, (int)i), dist - R, vx / dist, vy / dist, next.s});
  }
}

// diskJacobians: the rim's touching point, which the spin moves along the ground only
void Simulator::diskJacobians(int k, double nx, double ny) {
  const Disk& dk = cfg.disks[k];
  int i = dk.point;
  double tx = ny, ty = -nx;
  for (int m = 0; m < n; m++) {
    double jx = jac[i * 2 * n + m];
    double jy = jac[i * 2 * n + n + m];
    Jn[m] = nx * jx + ny * jy;
    Jt[m] = tx * jx + ty * jy;
  }
  if (dk.phi >= 0) Jt[dk.phi] += dk.radius;
}

void Simulator::contactForce(const Contact& st, double delta, double vn, double vt, double along, bool rolling, double& Fn, double& Ft, double& loss) const {
  const Ground& g = cfg.ground;
  double w = CONTACT_OMEGA;
  double zeta = g.zeta;
  double kn = st.mn * w * w;
  Fn = kn * delta - 2 * zeta * st.mn * w * vn;
  if (Fn < 0) Fn = 0;
  Ft = 0;
  if (g.friction > 0 && Fn > 0) {
    double kt = st.mt * w * w;
    double ct = 2 * st.mt * w;
    Ft = !rolling && st.hasAnchor ? -kt * (along - st.anchor) - ct * vt : -ct * vt;
    double lim = g.friction * Fn;
    if (Ft > lim) Ft = lim;
    else if (Ft < -lim) Ft = -lim;
  }
  loss = vn * (kn * delta - Fn) - Ft * vt;
}

void Simulator::applyContacts(const double* x, const double* v, double* force, int stage) {
  if (stage >= 0) stageContactPower[stage] = 0;
  if (!cfg.ground.on) return;
  sys.eval("pos", x, nullptr, pos.data());
  sys.eval("jac", x, nullptr, jac.data());
  double P = 0;
  // one touching point, with Jn and Jt filled: false if it cannot move into the ground
  auto push = [&](Contact& st, double gap, double along, bool rolling, int onKind, int onId, double ax, double ay, double nx, double ny, double tx, double ty) {
    if (!st.on) {
      double wn = mobility(x, Jn.data());
      if (wn < 1e-12) return;
      double wt = mobility(x, Jt.data());
      st = Contact{true, 1 / wn, wt > 1e-12 ? 1 / wt : 1 / wn, false, 0, true};
    }
    double vn = 0, vt = 0;
    for (int m = 0; m < n; m++) {
      vn += Jn[m] * v[m];
      vt += Jt[m] * v[m];
    }
    double Fn, Ft, loss;
    contactForce(st, -gap, vn, vt, along, rolling, Fn, Ft, loss);
    for (int m = 0; m < n; m++) force[m] += Jn[m] * Fn + Jt[m] * Ft;
    P += loss;
    if (capture) captured.push_back({0, ax, ay, onKind, onId, Fn * nx + Ft * tx, Fn * ny + Ft * ty});
  };
  for (size_t ci = 0; ci < contacts.size(); ci++) {
    int i = (int)ci;
    double along, nx, ny, tx, ty;
    double gap = contactGeometry(i, along, nx, ny, tx, ty);
    if (gap < 0) {
      Contact st = contacts[ci];
      push(st, gap, along, false, 0, cfg.pointIds[i], pos[2 * i], pos[2 * i + 1], nx, ny, tx, ty);
      contacts[ci] = st;
    }
  }
  std::vector<Feature> fts;
  for (size_t k = 0; k < cfg.disks.size(); k++) {
    diskFeatures((int)k, 0, fts);
    for (auto& ft : fts) {
      if (ft.gap >= 0) continue;
      diskJacobians((int)k, ft.nx, ft.ny);
      const Disk& dk = cfg.disks[k];
      auto it = diskContacts.find(ft.key);
      Contact st = it == diskContacts.end() ? Contact{} : it->second;
      push(st, ft.gap, ft.along, true, 2, dk.gear, pos[2 * dk.point] - dk.radius * ft.nx, pos[2 * dk.point + 1] - dk.radius * ft.ny, ft.nx, ft.ny, ft.ny, -ft.nx);
      if (st.on) diskContacts[ft.key] = st;
    }
  }
  P += applyPeaks(x, v, force);
  if (stage >= 0) stageContactPower[stage] = P;
}

// applyPeaks: the terrain's peaks pushing up the middles of bars resting across them (pos, jac filled)
double Simulator::applyPeaks(const double* x, const double* v, double* force) {
  const auto& peaks = cfg.ground.terrain.peaks;
  if (peaks.empty() || cfg.bars.empty()) return 0;
  double w0 = CONTACT_OMEGA;
  double zeta = cfg.ground.zeta;
  double P = 0;
  std::set<long long> live;
  for (size_t pi = 0; pi < peaks.size(); pi++) {
    double vx = peaks[pi].first, vy = peaks[pi].second;
    for (size_t bi = 0; bi < cfg.bars.size(); bi++) {
      const PeakBar& bar = cfg.bars[bi];
      int ia = bar.ia, ib = bar.ib;
      double ax = pos[2 * ia], ay = pos[2 * ia + 1], bx = pos[2 * ib], by = pos[2 * ib + 1];
      double dx = bx - ax, dy = by - ay;
      double L = jsHypot(dx, dy);
      if (L < 1e-9) continue;
      double s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
      if (s <= 0.01 || s >= 0.99) continue;
      double nx = -dy / L, ny = dx / L;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      if (ny < 0.5) continue;
      double delta = (vx - ax) * nx + (vy - ay) * ny;
      if (delta <= 0 || delta > PEAK_REACH) continue;
      long long key = ((long long)pi << 32) | (unsigned)bi;
      live.insert(key);
      double tx = dx / L, ty = dy / L;
      for (int m = 0; m < n; m++) {
        double jx = (1 - s) * jac[ia * 2 * n + m] + s * jac[ib * 2 * n + m];
        double jy = (1 - s) * jac[ia * 2 * n + n + m] + s * jac[ib * 2 * n + n + m];
        Jn[m] = nx * jx + ny * jy;
        Jt[m] = tx * jx + ty * jy;
      }
      double mass;
      auto it = peakContacts.find(key);
      if (it == peakContacts.end()) {
        double wn = mobility(x, Jn.data());
        if (wn < 1e-12) continue;
        mass = 1 / wn;
        peakContacts[key] = mass;
      } else
        mass = it->second;
      double vn = 0, vt = 0;
      for (int m = 0; m < n; m++) {
        vn += Jn[m] * v[m];
        vt += Jt[m] * v[m];
      }
      double kk = mass * w0 * w0;
      double Fn = kk * delta - 2 * zeta * mass * w0 * vn;
      if (Fn < 0) Fn = 0;
      double Ft = -2 * mass * w0 * vt;
      double lim = cfg.ground.friction * Fn;
      Ft = std::max(-lim, std::min(lim, Ft));
      for (int m = 0; m < n; m++) force[m] += Jn[m] * Fn + Jt[m] * Ft;
      P += vn * (kk * delta - Fn) - Ft * vt;
      if (capture) captured.push_back({0, ax + s * dx, ay + s * dy, 1, bar.link, Fn * nx + Ft * tx, Fn * ny + Ft * ty});
    }
  }
  for (auto it = peakContacts.begin(); it != peakContacts.end();) it = live.count(it->first) ? std::next(it) : peakContacts.erase(it);
  return P;
}

// peakDepths: for each peak and bar, how far the peak pokes above the bar's middle (pos filled)
template <class F>
void Simulator::peakDepths(F each) {
  const auto& peaks = cfg.ground.terrain.peaks;
  for (size_t pi = 0; pi < peaks.size(); pi++) {
    double vx = peaks[pi].first, vy = peaks[pi].second;
    for (size_t bi = 0; bi < cfg.bars.size(); bi++) {
      int ia = cfg.bars[bi].ia, ib = cfg.bars[bi].ib;
      double ax = pos[2 * ia], ay = pos[2 * ia + 1], bx = pos[2 * ib], by = pos[2 * ib + 1];
      double dx = bx - ax, dy = by - ay;
      double L = jsHypot(dx, dy);
      if (L < 1e-9) continue;
      double s = ((vx - ax) * dx + (vy - ay) * dy) / (L * L);
      if (s <= 0.01 || s >= 0.99) continue;
      double nx = -dy / L, ny = dx / L;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      if (ny < 0.5) continue;
      double delta = (vx - ax) * nx + (vy - ay) * ny;
      if (delta <= PEAK_REACH) each(((long long)pi << 32) | (unsigned)bi, delta);
    }
  }
}

// updateContacts: after a step, drop contacts that lifted off, anchor new ones, let one pushed past μF_n slide
void Simulator::updateContacts(double h, const std::vector<double>& w) {
  double avg = 0;
  for (size_t k = 0; k < w.size(); k++) avg = avg + w[k] * stageContactPower[k];
  dissipated += avg * h;
  if (!cfg.ground.on) {
    std::fill(contacts.begin(), contacts.end(), Contact{});
    diskContacts.clear();
    return;
  }
  sys.eval("pos", q.data(), nullptr, pos.data());
  sys.eval("jac", q.data(), nullptr, jac.data());
  if (!diskContacts.empty()) {
    std::set<long long> live;
    std::vector<Feature> fts;
    for (size_t k = 0; k < cfg.disks.size(); k++) {
      diskFeatures((int)k, 0, fts);
      for (auto& ft : fts) {
        if (ft.gap >= 0) continue;
        live.insert(ft.key);
        auto it = diskContacts.find(ft.key);
        if (it != diskContacts.end()) it->second.fresh = false;
      }
    }
    for (auto it = diskContacts.begin(); it != diskContacts.end();) it = live.count(it->first) ? std::next(it) : diskContacts.erase(it);
  }
  for (size_t ci = 0; ci < contacts.size(); ci++) {
    Contact& st = contacts[ci];
    if (!st.on) continue;
    double along, nx, ny, tx, ty;
    double gap = contactGeometry((int)ci, along, nx, ny, tx, ty);
    if (gap >= 0) {
      st = Contact{};
      continue;
    }
    st.fresh = false;
    if (!st.hasAnchor) {
      st.hasAnchor = true;
      st.anchor = along;
      continue;
    }
    double vn = 0;
    for (int m = 0; m < n; m++) vn += Jn[m] * qd[m];
    double W = CONTACT_OMEGA;
    double Fn = std::max(0.0, st.mn * W * W * -gap - 2 * cfg.ground.zeta * st.mn * W * vn);
    double lim = cfg.ground.friction * Fn;
    double kt = st.mt * W * W;
    double spring = -kt * (along - st.anchor);
    if (std::fabs(spring) > lim) st.anchor = along + (spring > 0 ? 1 : -1) * (lim / kt);
  }
}

// nearGround: whether any point touches the ground or could reach it within the next step
bool Simulator::nearGround(double h) {
  for (auto& c : contacts)
    if (c.on) return true;
  if (!peakContacts.empty() || !diskContacts.empty()) return true;
  sys.eval("pos", q.data(), nullptr, pos.data());
  sys.eval("jac", q.data(), nullptr, jac.data());
  bool nearPeak = false;
  peakDepths([&](long long, double delta) {
    if (delta > -0.01) nearPeak = true;
  });
  if (nearPeak) return true;
  auto closing = [&]() {
    double vn = 0;
    for (int m = 0; m < n; m++) vn += Jn[m] * qd[m];
    return 2 * h * std::max(0.0, -vn) + 1e-4;
  };
  for (size_t ci = 0; ci < contacts.size(); ci++) {
    double along, nx, ny, tx, ty;
    double gap = contactGeometry((int)ci, along, nx, ny, tx, ty);
    if (gap < closing()) return true;
  }
  std::vector<Feature> fts;
  for (size_t k = 0; k < cfg.disks.size(); k++) {
    diskFeatures((int)k, 0.25, fts);
    for (auto& ft : fts) {
      diskJacobians((int)k, ft.nx, ft.ny);
      if (ft.gap < closing()) return true;
    }
  }
  return false;
}

// contactEnergy: what the ground contacts and slider stops store, ½kδ² each
double Simulator::contactEnergy() {
  double V = 0;
  if (!cfg.stops.empty()) {
    sys.eval("stops", q.data(), nullptr, stopBuf.data());
    for (size_t k = 0; k < cfg.stops.size(); k++) {
      double delta[2], push[2];
      stopDepths((int)k, delta, push);
      for (int end = 0; end < 2; end++) {
        size_t key = 2 * k + end;
        if (delta[end] > 0 && stopHas[key]) V += 0.5 * stopMass[key] * CONTACT_OMEGA * CONTACT_OMEGA * delta[end] * delta[end];
      }
    }
  }
  if (!cfg.ground.on) return V;
  if (!peakContacts.empty()) {
    sys.eval("pos", q.data(), nullptr, pos.data());
    peakDepths([&](long long key, double delta) {
      auto it = peakContacts.find(key);
      if (it != peakContacts.end() && delta > 0) V += 0.5 * it->second * CONTACT_OMEGA * CONTACT_OMEGA * delta * delta;
    });
  }
  sys.eval("pos", q.data(), nullptr, pos.data());
  sys.eval("jac", q.data(), nullptr, jac.data());
  for (size_t ci = 0; ci < contacts.size(); ci++) {
    if (!contacts[ci].on) continue;
    double along, nx, ny, tx, ty;
    double gap = contactGeometry((int)ci, along, nx, ny, tx, ty);
    if (gap < 0) V += 0.5 * contacts[ci].mn * CONTACT_OMEGA * CONTACT_OMEGA * gap * gap;
  }
  if (!diskContacts.empty()) {
    std::vector<Feature> fts;
    for (size_t k = 0; k < cfg.disks.size(); k++) {
      diskFeatures((int)k, 0, fts);
      for (auto& ft : fts) {
        auto it = diskContacts.find(ft.key);
        if (it != diskContacts.end() && ft.gap < 0) V += 0.5 * it->second.mn * CONTACT_OMEGA * CONTACT_OMEGA * ft.gap * ft.gap;
      }
    }
  }
  return V;
}

int Simulator::contactCount() const {
  int k = (int)diskContacts.size();
  for (auto& c : contacts)
    if (c.on) k++;
  return k;
}

// ---- slider end stops (SliderStops.ts) ----

void Simulator::stopDepths(int k, double* delta, double* push) const {
  const SliderStop& st = cfg.stops[k];
  double s = stopBuf[k * (n + 1)];
  delta[0] = st.hasMin ? st.min - s : -INF;
  push[0] = 1;
  delta[1] = st.hasMax ? s - st.max : -INF;
  push[1] = -1;
}

void Simulator::applyStops(const double* x, const double* v, double* force, int stage) {
  if (cfg.stops.empty()) return;
  sys.eval("stops", x, nullptr, stopBuf.data());
  double P = 0;
  std::vector<double>& g = stopGrad;
  for (size_t k = 0; k < cfg.stops.size(); k++) {
    const SliderStop& st = cfg.stops[k];
    size_t o = k * (n + 1);
    for (int m = 0; m < n; m++) g[m] = stopBuf[o + 1 + m];
    double sd = 0;
    for (int m = 0; m < n; m++) sd += g[m] * v[m];
    double delta[2], push[2];
    stopDepths((int)k, delta, push);
    for (int end = 0; end < 2; end++) {
      if (delta[end] <= 0) continue;
      size_t key = 2 * k + end;
      if (!stopHas[key]) {
        double w = mobility(x, g.data());
        if (w < 1e-12) continue;
        stopMass[key] = 1 / w;
        stopHas[key] = 1;
        stopFresh[key] = 1;
      }
      double mass = stopMass[key];
      double w0 = CONTACT_OMEGA;
      double kk = mass * w0 * w0;
      double ddelta = -push[end] * sd;
      double F = kk * delta[end] + 2 * st.zeta * mass * w0 * ddelta;
      if (F < 0) F = 0;
      for (int m = 0; m < n; m++) force[m] += push[end] * F * g[m];
      if (capture) capturedStops.emplace_back(st.joint, push[end] * F);
      P += ddelta * (F - kk * delta[end]);
    }
  }
  if (stage >= 0) stageContactPower[stage] += P;
}

// updateStops: forget stops the joints have left; whether any joint is at, or within reach of, a stop
bool Simulator::updateStops(double h) {
  if (cfg.stops.empty()) return false;
  sys.eval("stops", q.data(), nullptr, stopBuf.data());
  bool near = false;
  for (size_t k = 0; k < cfg.stops.size(); k++) {
    size_t o = k * (n + 1);
    double sd = 0;
    for (int m = 0; m < n; m++) sd += stopBuf[o + 1 + m] * qd[m];
    double delta[2], push[2];
    stopDepths((int)k, delta, push);
    for (int end = 0; end < 2; end++) {
      size_t key = 2 * k + end;
      if (delta[end] <= 0) stopHas[key] = 0;
      else if (stopFresh[key] && stopHas[key]) stopFresh[key] = 0;
      if (delta[end] > -(2 * h * std::fabs(sd) + 1e-4)) near = true;
    }
  }
  return near;
}

// ---- Stepper.adaptiveStep: Dormand–Prince RK45 over h, in sub-steps its error estimate sizes ----

bool Simulator::adaptiveStep(double h) {
  double tol = std::max(cfg.tolerance, 1e-12);
  double left = h;
  double dt = std::min(h, adaptiveDt > 0 ? adaptiveDt : h);
  int guard = 0;
  while (left > 1e-12) {
    if (++guard > 20000) return false;
    dt = std::min(dt, left);
    q0 = q;
    v0 = qd;
    if (!tableauStep(DOPRI_A, DOPRI_B, dt)) return false;
    double err = 0;
    for (int i = 0; i < n; i++) {
      double eq = 0, ev = 0;
      for (int s = 0; s < 7; s++) {
        double d = DOPRI_B[s] - DOPRI_E[s];
        eq += d * stageV[s][i];
        ev += d * stageA[s][i];
      }
      err = std::max({err, std::fabs(dt * eq) / (tol * (1 + std::fabs(q[i]))), std::fabs(dt * ev) / (tol * (1 + std::fabs(qd[i])))});
    }
    double grow = err > 0 ? 0.9 * std::pow(err, -0.2) : 5;
    if (err <= 1 || dt <= 1e-7) {
      if (!finishStep(dt, DOPRI_B)) return false;
      left -= dt;
      dt *= std::min(5.0, std::max(0.2, grow));
      adaptiveDt = dt;
    } else {
      q = q0;
      qd = v0;
      dt *= std::max(0.1, grow);
    }
  }
  return true;
}

}  // namespace linkage
