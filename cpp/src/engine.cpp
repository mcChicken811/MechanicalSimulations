// The C++ training engine (see engine.hpp). Each function names the TypeScript it follows; the
// arithmetic is written in the same order, so the two agree as closely as their sin and cos do.
#include "linkage/engine.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <thread>

namespace linkage {

namespace {

constexpr double NaN = std::numeric_limits<double>::quiet_NaN();
constexpr double PI = 3.141592653589793;

// mechanics/linalg.ts solveInPlace: Gaussian elimination with partial pivoting.
bool solveInPlace(std::vector<double>& A, std::vector<double>& b, int n) {
  for (int k = 0; k < n; k++) {
    int piv = k;
    double max = std::fabs(A[k * n + k]);
    for (int i = k + 1; i < n; i++) {
      double v = std::fabs(A[i * n + k]);
      if (v > max) {
        max = v;
        piv = i;
      }
    }
    if (max < 1e-14) return false;
    if (piv != k) {
      for (int j = 0; j < n; j++) std::swap(A[k * n + j], A[piv * n + j]);
      std::swap(b[k], b[piv]);
    }
    double akk = A[k * n + k];
    for (int i = k + 1; i < n; i++) {
      double factor = A[i * n + k] / akk;
      if (factor == 0) continue;
      for (int j = k; j < n; j++) A[i * n + j] -= factor * A[k * n + j];
      b[i] -= factor * b[k];
    }
  }
  for (int i = n - 1; i >= 0; i--) {
    double s = b[i];
    for (int j = i + 1; j < n; j++) s -= A[i * n + j] * b[j];
    b[i] = s / A[i * n + i];
  }
  return true;
}

// mechanics/model.ts QUANTITY_SCALE and QUANTITY_IS_RATE
double quantityScale(int q) { return q == ANGLE || q == OMEGA ? 180 / PI : q == SPIN ? 60 / (2 * PI) : 1; }
bool quantityIsRate(int q) { return q == VX || q == VY || q == OMEGA || q == SPIN; }

double sign(double x) { return x > 0 ? 1 : x < 0 ? -1 : x; }

// mechanics/simulate.ts TABLEAUX: c is not needed (the stages are found from a)
struct Tableau { std::vector<std::vector<double>> a; std::vector<double> b; };
const Tableau& tableau(int integrator) {
  static const Tableau T[] = {
      {{{}}, {1}},
      {{{}, {0.5}}, {0, 1}},
      {{{}, {1}}, {0.5, 0.5}},
      {{{}, {0.5}, {-1, 2}}, {1.0 / 6, 2.0 / 3, 1.0 / 6}},
      {{{}, {0.5}, {0, 0.5}, {0, 0, 1}}, {1.0 / 6, 1.0 / 3, 1.0 / 3, 1.0 / 6}},
  };
  return T[std::min(std::max(integrator, 0), 4)];
}

}  // namespace

// ---- System: the equations from the tables (mechanics/run/tables.ts evaluateSet) ----

System::System(const Config& c) : n(c.n), nc(c.nc), params(c.params), cfg(c) {
  vars.resize(2 * n + params.size());
  atoms.resize(c.tables->atoms.kind.size());
  massBuf.resize(n * (n + 1) / 2);
  springBuf.resize(c.springs.size() * (n + 1));
  zeros.assign(n, 0.0);
}

void System::eval(const char* name, const double* q, const double* qd, double* out) {
  const TermTable& T = cfg.tables->sets.at(name);
  const AtomTable& A = cfg.tables->atoms;
  for (int i = 0; i < n; i++) {
    vars[i] = q[i];
    vars[n + i] = qd ? qd[i] : 0;
  }
  for (size_t k = 0; k < params.size(); k++) vars[2 * n + k] = params[k];
  for (uint32_t i : T.atomsUsed) {
    uint32_t s = A.argStart[i], e = A.argStart[i + 1];
    if (A.kind[i] == 0) {
      atoms[i] = vars[A.argVar[s]];
      continue;
    }
    double x = A.argCoef[s] == 1 ? vars[A.argVar[s]] : A.argCoef[s] * vars[A.argVar[s]];
    for (uint32_t k = s + 1; k < e; k++) x = x + (A.argCoef[k] == 1 ? vars[A.argVar[k]] : A.argCoef[k] * vars[A.argVar[k]]);
    atoms[i] = A.kind[i] == 1 ? std::sin(x) : std::cos(x);
  }
  const uint32_t GROUP = 100;
  for (size_t i = 0; i + 1 < T.outStart.size(); i++) {
    uint32_t s = T.outStart[i], e = T.outStart[i + 1];
    double total = 0;
    for (uint32_t g = s; g < e; g += GROUP) {
      double sum = 0;
      for (uint32_t j = g; j < std::min(e, g + GROUP); j++) {
        double term = T.termCoef[j];
        for (uint32_t k = T.factorStart[j]; k < T.factorStart[j + 1]; k++) {
          double a = atoms[T.factorAtom[k]];
          uint32_t pw = T.factorPow[k];
          term = term * (pw == 1 ? a : pw == 2 ? a * a : std::pow(a, (double)pw));
        }
        sum = j == g ? term : sum + term;
      }
      total = g == s ? sum : total + sum;
    }
    out[i] = total;
  }
}

// NumericSystem.mass: the upper triangle, mirrored
void System::mass(const double* q, double* M) {
  eval("mass", q, nullptr, massBuf.data());
  for (int i = 0, k = 0; i < n; i++)
    for (int j = i; j < n; j++, k++) {
      M[i * n + j] = massBuf[k];
      M[j * n + i] = massBuf[k];
    }
}

// NumericSystem.force: f, and the springs' −∂V/∂q
void System::force(const double* q, const double* qd, double* f) {
  eval("force", q, qd, f);
  if (cfg.springs.empty()) return;
  eval("springs", q, nullptr, springBuf.data());
  for (size_t j = 0; j < cfg.springs.size(); j++) {
    const Spring& sp = cfg.springs[j];
    size_t o = j * (n + 1);
    double len = std::sqrt(std::max(springBuf[o], 0.0));
    double rest = params[sp.rest];
    if (sp.tensionOnly && len < rest) continue;
    double c = rest == 0 ? params[sp.k] : params[sp.k] * (1 - rest / std::max(len, 1e-9));
    for (int i = 0; i < n; i++) f[i] -= c * springBuf[o + 1 + i];
  }
}

double System::springEnergy(const double* q) {
  if (cfg.springs.empty()) return 0;
  eval("springs", q, nullptr, springBuf.data());
  double V = 0;
  for (size_t j = 0; j < cfg.springs.size(); j++) {
    const Spring& sp = cfg.springs[j];
    double stretch = std::sqrt(std::max(springBuf[j * (n + 1)], 0.0)) - params[sp.rest];
    if (!sp.tensionOnly || stretch > 0) V += 0.5 * params[sp.k] * stretch * stretch;
  }
  return V;
}

void System::energy(const double* q, const double* qd, double& T, double& V) {
  double out[2];
  eval("energy", q, qd, out);
  T = out[0];
  V = out[1] + springEnergy(q);
}

// ---- Simulator (mechanics/simulate.ts) ----

Simulator::Simulator(const Config& c) : cfg(c), sys(c), n(c.n), nc(c.nc) {
  q = c.coordInitial;
  qd.assign(n, 0);
  M.assign(n * n, 0);
  f.assign(n, 0);
  K.assign((n + nc) * (n + nc), 0);
  rhs.assign(n + nc, 0);
  Phi.assign(nc, 0);
  PhiQ.assign(nc * n, 0);
  gam.assign(nc, 0);
  JJt.assign(nc * nc, 0);
  mu.assign(nc, 0);
  K2.assign((n + nc) * (n + nc), 0);
  r2.assign(n + nc, 0);
  pos.assign(2 * c.activePoints.size(), 0);
  jac.assign(2 * n * c.activePoints.size(), 0);
  gears.assign(c.gearIds.size(), 0);
  housings.assign(c.motorAngleIds.size(), 0);
  for (size_t i = 0; i < c.activePoints.size(); i++) pointIdx[c.activePoints[i]] = (int)i;
  stageV.assign(7, std::vector<double>(n, 0));
  stageA.assign(7, std::vector<double>(n, 0));
  q0.assign(n, 0);
  v0.assign(n, 0);
  tq.assign(n, 0);
  tv.assign(n, 0);
  stageMotorPower.assign(7, 0);
  sensorRow.assign(n, 0);
  motorStiff.assign(c.motors.size(), 1);
  size_t ne = c.joints.size() + c.meshes;
  power.assign(ne, 0);
  stagePower.assign(7, std::vector<double>(ne, 0));
  size_t maxBodies = 1;
  for (auto& j : c.joints) maxBodies = std::max(maxBodies, j.bars.size() + j.gears.size() + 1);
  bodyGrad.assign(maxBodies, std::vector<double>(n, 0));
  meshBuf.assign(c.meshes * n, 0);
  stageAirPower.assign(7, 0);
  propGears.assign(c.gearIds.size(), 0);
  contacts.assign(c.activePoints.size(), Contact{});
  Jn.assign(n, 0);
  Jt.assign(n, 0);
  stageContactPower.assign(7, 0);
  stopBuf.assign(c.stops.size() * (n + 1), 0);
  stopMass.assign(2 * c.stops.size(), 0);
  stopHas.assign(2 * c.stops.size(), 0);
  stopFresh.assign(2 * c.stops.size(), 0);
  stopGrad.assign(n, 0);
}

// RunCore.fresh: a new simulator's state (the buffers kept)
void Simulator::clear() {
  q = cfg.coordInitial;
  std::fill(qd.begin(), qd.end(), 0.0);
  t = motorWork = airWork = dissipated = 0;
  std::fill(motorStiff.begin(), motorStiff.end(), 1.0);
  motorCheck = 0;
  adaptiveDt = 0;
  std::fill(power.begin(), power.end(), 0.0);
  std::fill(contacts.begin(), contacts.end(), Contact{});
  diskContacts.clear();
  peakContacts.clear();
  std::fill(stopHas.begin(), stopHas.end(), 0);
  std::fill(stopFresh.begin(), stopFresh.end(), 0);
}

int Simulator::gearSlot(int id) const {
  for (size_t i = 0; i < cfg.gearIds.size(); i++)
    if (cfg.gearIds[i] == id) return (int)i;
  return -1;
}

int Simulator::motorIndex(int id) const {
  for (size_t k = 0; k < cfg.motors.size(); k++)
    if (cfg.motors[k].id == id) return (int)k;
  return -1;
}

// MotorDrive.motorTorque
double Simulator::motorTorque(int k, const double* v) const {
  const Motor& m = cfg.motors[k];
  double w = 0;
  for (auto& t : m.terms) w += t.second * v[t.first];
  double tau = sys.params[m.tau];
  double b = m.b >= 0 ? sys.params[m.b] : 0;
  double s = motorStiff[k];
  if (s >= 1) return tau - b * w;
  bool controlled = false;
  for (auto& c : controllers)
    if (c.motor == m.id && c.sign != 0) controlled = true;
  return controlled ? tau - s * b * w : s * (tau - b * w);
}

void Simulator::setMotorTorque(int gear, double tau) {
  int k = motorIndex(gear);
  if (k >= 0) sys.params[cfg.motors[k].tau] = tau;
}

// Simulator.accelerations
bool Simulator::accelerations(const double* x, const double* v, double* out, int stage) {
  sys.mass(x, M.data());
  sys.force(x, v, f.data());
  if (cfg.friction.on) applyFriction(x, v, f.data(), stage >= 0 ? stagePower[stage].data() : power.data());
  for (int i = 0; i < n; i++) {
    double s = 0;
    for (int j = 0; j < n; j++) s += M[i * n + j] * v[j];
    f[i] -= cfg.damping * s;
  }
  for (size_t k = 0; k < cfg.motors.size(); k++) {
    const Motor& m = cfg.motors[k];
    if (motorStiff[k] >= 1) continue;
    double w = 0;
    for (auto& t : m.terms) w += t.second * v[t.first];
    double d = motorTorque((int)k, v) - (sys.params[m.tau] - (m.b >= 0 ? sys.params[m.b] * w : 0));
    for (auto& t : m.terms) f[t.first] += t.second * d;
  }
  applyPropellers(x, v, f.data(), stage);
  applyContacts(x, v, f.data(), stage);
  applyStops(x, v, f.data(), stage);
  if (stage >= 0) {
    double P = 0;
    for (size_t k = 0; k < cfg.motors.size(); k++) {
      double w = 0;
      for (auto& t : cfg.motors[k].terms) w += t.second * v[t.first];
      P += motorTorque((int)k, v) * w;
    }
    stageMotorPower[stage] = P;
  }
  if (solveKKT(x, v, 1e-10) || solveKKT(x, v, 1e-6)) {
    for (int i = 0; i < n; i++) out[i] = rhs[i];
    return true;
  }
  return false;
}

// Simulator.solveKKT
bool Simulator::solveKKT(const double* x, const double* v, double eps) {
  int N = n + nc;
  std::fill(K.begin(), K.end(), 0.0);
  for (int i = 0; i < n; i++) {
    for (int j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
    rhs[i] = f[i];
  }
  if (nc > 0) {
    sys.eval("phi", x, nullptr, Phi.data());
    sys.eval("phiQ", x, nullptr, PhiQ.data());
    sys.eval("gamma", x, v, gam.data());
    const double alpha = 10, beta = 10;
    for (int k = 0; k < nc; k++) {
      double phiDot = 0;
      for (int j = 0; j < n; j++) {
        double val = PhiQ[k * n + j];
        K[(n + k) * N + j] = val;
        K[j * N + n + k] = val;
        phiDot += val * v[j];
      }
      K[(n + k) * N + n + k] = -eps;
      rhs[n + k] = gam[k] - 2 * alpha * phiDot - beta * beta * Phi[k];
    }
  }
  return solveInPlace(K, rhs, N);
}

// Simulator.response: rowᵀ A g
double Simulator::response(const double* x, const double* g, const double* row) {
  int N = n + nc;
  sys.mass(x, M.data());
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
  if (!solveInPlace(K2, r2, N)) return 0;
  double w = 0;
  for (int i = 0; i < n; i++) w += row[i] * r2[i];
  return w;
}

// MotorDrive.limitMotorDamping
void Simulator::limitMotorDamping(double h) {
  bool waiting = motorCheck-- > 0;
  bool any = false;
  for (auto& m : cfg.motors)
    if (m.b >= 0) any = true;
  if (waiting || !any) return;
  motorCheck = 50;
  for (size_t k = 0; k < cfg.motors.size(); k++) {
    const Motor& m = cfg.motors[k];
    if (m.b < 0 || !(sys.params[m.b] > 0)) {
      motorStiff[k] = 1;
      continue;
    }
    std::vector<double> g(n, 0);
    for (auto& t : m.terms) g[t.first] += t.second;
    double inv = response(q.data(), g.data(), g.data());
    motorStiff[k] = inv > 0 ? std::min(1.0, 2 / (inv * h * sys.params[m.b])) : 1;
  }
}

// Simulator.step: near the ground or a stop, in four parts (eight for very dead impacts)
bool Simulator::step(double h) {
  limitMotorDamping(h);
  if (!controllers.empty()) runControllers(h);
  bool ground = cfg.ground.on && nearGround(h);
  bool atStops = updateStops(h);
  if (ground || atStops) {
    bool deadStop = false;
    for (auto& st : cfg.stops)
      if (st.zeta > 1) deadStop = true;
    bool dead = (ground && cfg.ground.zeta > 1) || (atStops && deadStop);
    int parts = dead ? 8 : 4;
    for (int k = 0; k < parts; k++)
      if (!rkStep(h / parts)) return false;
    return true;
  }
  return rkStep(h);
}

// Stepper.rkStep: the fixed-step integrators (the adaptive one in forces.cpp)
bool Simulator::rkStep(double h) {
  if (n == 0) return true;
  if (cfg.integrator == 7) return adaptiveStep(h);
  q0 = q;
  v0 = qd;
  std::vector<double> weights;
  if (cfg.integrator == 5 || cfg.integrator == 6) {
    if (!accelerations(q0.data(), v0.data(), stageA[0].data(), 0)) return false;
    if (cfg.integrator == 5) {
      for (int i = 0; i < n; i++) {
        qd[i] = v0[i] + h * stageA[0][i];
        q[i] = q0[i] + h * qd[i];
      }
      weights = {1};
    } else {
      for (int i = 0; i < n; i++) {
        q[i] = q0[i] + h * v0[i] + 0.5 * h * h * stageA[0][i];
        tv[i] = v0[i] + h * stageA[0][i];
      }
      if (!accelerations(q.data(), tv.data(), stageA[1].data(), 1)) return false;
      for (int i = 0; i < n; i++) qd[i] = v0[i] + 0.5 * h * (stageA[0][i] + stageA[1][i]);
      weights = {0.5, 0.5};
    }
  } else {
    const Tableau& T = tableau(cfg.integrator);
    if (!tableauStep(T.a, T.b, h)) return false;
    weights = T.b;
  }
  return finishStep(h, weights);
}

// Stepper.tableauStep: an explicit Runge–Kutta step from (q0, v0) into q, q̇
bool Simulator::tableauStep(const std::vector<std::vector<double>>& a, const std::vector<double>& b, double h) {
  for (size_t s = 0; s < b.size(); s++) {
    tq = q0;
    tv = v0;
    const auto& row = a[s];
    for (size_t k = 0; k < row.size(); k++) {
      double w = row[k];
      if (!w) continue;
      for (int i = 0; i < n; i++) {
        tq[i] += h * w * stageV[k][i];
        tv[i] += h * w * stageA[k][i];
      }
    }
    stageV[s] = tv;
    if (!accelerations(tq.data(), tv.data(), stageA[s].data(), (int)s)) return false;
  }
  for (int i = 0; i < n; i++) {
    double dq = 0, dv = 0;
    for (size_t s = 0; s < b.size(); s++) {
      dq += b[s] * stageV[s][i];
      dv += b[s] * stageA[s][i];
    }
    q[i] = q0[i] + h * dq;
    qd[i] = v0[i] + h * dv;
  }
  return true;
}

// Simulator.finishStep: time, work and heat, then projection, contacts and stops
bool Simulator::finishStep(double h, const std::vector<double>& w) {
  t += h;
  double avg = 0;
  for (size_t k = 0; k < w.size(); k++) avg = avg + w[k] * stageMotorPower[k];
  motorWork += avg * h;
  double air = 0;
  for (size_t k = 0; k < w.size(); k++) air = air + w[k] * stageAirPower[k];
  airWork += air * h;
  updateHeat(h, w);
  project();
  updateContacts(h, w);
  updateStops(h);
  for (int i = 0; i < n; i++)
    if (!std::isfinite(q[i]) || !std::isfinite(qd[i])) return false;
  return true;
}

// Simulator.project
void Simulator::project() {
  if (nc == 0) return;
  auto buildJJt = [&]() {
    for (int a = 0; a < nc; a++)
      for (int b = 0; b < nc; b++) {
        double s = 0;
        for (int j = 0; j < n; j++) s += PhiQ[a * n + j] * PhiQ[b * n + j];
        JJt[a * nc + b] = s + (a == b ? 1e-12 : 0);
      }
  };
  for (int iter = 0; iter < 3; iter++) {
    sys.eval("phi", q.data(), nullptr, Phi.data());
    double err = 0;
    for (int k = 0; k < nc; k++) err = std::max(err, std::fabs(Phi[k]));
    if (err < 1e-12) break;
    sys.eval("phiQ", q.data(), nullptr, PhiQ.data());
    buildJJt();
    mu = Phi;
    if (!solveInPlace(JJt, mu, nc)) break;
    for (int j = 0; j < n; j++)
      for (int k = 0; k < nc; k++) q[j] -= PhiQ[k * n + j] * mu[k];
  }
  sys.eval("phiQ", q.data(), nullptr, PhiQ.data());
  buildJJt();
  for (int k = 0; k < nc; k++) {
    double s = 0;
    for (int j = 0; j < n; j++) s += PhiQ[k * n + j] * qd[j];
    mu[k] = s;
  }
  if (solveInPlace(JJt, mu, nc))
    for (int j = 0; j < n; j++)
      for (int k = 0; k < nc; k++) qd[j] -= PhiQ[k * n + j] * mu[k];
}

double Simulator::constraintError() {
  if (nc == 0) return 0;
  sys.eval("phi", q.data(), nullptr, Phi.data());
  double e = 0;
  for (int k = 0; k < nc; k++) e = std::max(e, std::fabs(Phi[k]));
  return e;
}

// ---- sensors (mechanics/simulate/Sensors.ts) ----

void Simulator::prepare(const double* x) {
  sys.eval("pos", x, nullptr, pos.data());
  sys.eval("jac", x, nullptr, jac.data());
  if (!gears.empty()) sys.eval("gearAngles", x, nullptr, gears.data());
}

double Simulator::pointRow(int pid, int axis, double w, std::vector<double>& row) {
  auto it = pointIdx.find(pid);
  if (pid < 0 || it == pointIdx.end()) return 0;
  int i = it->second;
  for (int m = 0; m < n; m++) row[m] += w * jac[i * 2 * n + axis * n + m];
  return w * pos[2 * i + axis];
}

Simulator::Reading Simulator::read(const SensorSpec& s, const double* v, bool& hasLast, double& last, std::vector<double>& row) {
  row.assign(n, 0);
  Reading none{0, false, 0, false};
  int qn = s.quantity;
  int axis = qn == X || qn == VX ? 0 : 1;
  double value;
  if (qn == SPIN) {
    const Propeller* pr = nullptr;
    for (auto& p : cfg.propellers)
      if (p.id == s.gear) pr = &p;
    if (!pr || pr->spin < 0) return none;
    row[pr->spin] = 1;
    return {v[pr->spin], false, 0, true};
  }
  if (qn == ANGLE || qn == OMEGA) {
    if (s.a >= 0 && s.b >= 0) {
      auto ia = pointIdx.find(s.a), ib = pointIdx.find(s.b);
      if (ia == pointIdx.end() || ib == pointIdx.end()) return none;
      int a = ia->second, b = ib->second;
      double dx = pos[2 * b] - pos[2 * a];
      double dy = pos[2 * b + 1] - pos[2 * a + 1];
      double L2 = dx * dx + dy * dy;
      if (L2 == 0) L2 = 1e-12;
      for (int m = 0; m < n; m++) {
        double ddx = jac[b * 2 * n + m] - jac[a * 2 * n + m];
        double ddy = jac[b * 2 * n + n + m] - jac[a * 2 * n + n + m];
        row[m] = (dx * ddy - dy * ddx) / L2;
      }
      double raw = std::atan2(dy, dx);
      value = !hasLast ? raw : last + std::atan2(std::sin(raw - last), std::cos(raw - last));
      hasLast = true;
      last = value;
    } else {
      int gi = gearSlot(s.gear);
      int k = gi >= 0 ? cfg.gearCoord[gi] : -1;
      if (k >= 0) row[k] = 1;
      value = s.angle0 + (gi >= 0 ? gears[gi] : 0);
    }
  } else if (s.a >= 0 && s.b >= 0) {
    value = pointRow(s.a, axis, 0.5, row) + pointRow(s.b, axis, 0.5, row);
  } else {
    value = pointRow(s.point >= 0 ? s.point : s.center, axis, 1, row);
  }
  double rate = 0;
  for (int m = 0; m < n; m++) rate += row[m] * v[m];
  if (quantityIsRate(qn)) return {rate, false, 0, true};
  return {value, true, rate, true};
}

// ---- PID controllers (mechanics/simulate/Controllers.ts) ----

void Simulator::applyDirection(Controller& c) {
  c.detected = 0;
  int k = motorIndex(c.motor);
  prepare(q.data());
  Reading r = read(c.sensor, qd.data(), c.hasLastAngle, c.lastAngle, sensorRow);
  if (k >= 0 && r.hasRow) {
    std::vector<double> g(n, 0);
    for (auto& t : cfg.motors[k].terms) g[t.first] += t.second;
    double w = response(q.data(), g.data(), sensorRow.data());
    c.detected = std::fabs(w) > 1e-9 ? (int)sign(w) : 0;
  }
  c.sign = c.direction == 1 ? 1 : c.direction == -1 ? -1 : c.detected;
}

void Simulator::setControllers() {
  controllers.clear();
  for (auto& sp : cfg.controllers) {
    Controller c;
    static_cast<ControllerSpec&>(c) = sp;
    applyDirection(c);
    controllers.push_back(c);
  }
  runControllers(0);
}

void Simulator::runControllers(double h) {
  if (!controllers.empty()) prepare(q.data());
  for (auto& c : controllers) {
    Reading r = read(c.sensor, qd.data(), c.hasLastAngle, c.lastAngle, sensorRow);
    double k = quantityScale(c.sensor.quantity);
    double y = r.value * k;
    double dy;
    if (r.hasRate) dy = r.rate * k;
    else {
      double raw = !c.hasPrevY || h <= 0 ? 0 : (y - c.prevY) / h;
      c.dFilt += h > 0 ? (raw - c.dFilt) * (h / (0.02 + h)) : 0;
      dy = c.dFilt;
    }
    c.prevY = y;
    c.hasPrevY = true;
    double e = c.target - y;
    double max = std::fabs(c.max);
    auto rawU = [&](double u) { return c.sign * (c.kp * e + c.ki * u - c.kd * dy); };
    double free = rawU(c.integral + e * h);
    if (h > 0 && !(std::fabs(free) > max && sign(free) == sign(c.sign * e))) c.integral += e * h;
    double u = std::max(-max, std::min(max, rawU(c.integral)));
    c.y = y;
    c.e = e;
    c.u = c.sign == 0 ? 0 : u;
    setMotorTorque(c.motor, c.u);
  }
}

// ---- Env (headless/HeadlessEnv.ts with chips/ChipBank.ts, ChipIO.ts, WireMonitor.ts; headless/probes.ts) ----

Env::Env(const Config& c) : sim(c), cfg(c) {
  size_t size = 0;
  for (int s : c.readSizes) size += s;
  obs.assign(size, 0);
  probe.assign(c.probes.size(), 0);
  snapped.assign(c.wires.size(), 0);
  ratio.assign(c.wires.size(), 0);
  anchorXY.assign(4, 0);
  for (auto& r : c.reads) {
    unwrapHas.emplace_back(r.specs.size(), 0);
    unwrapLast.emplace_back(r.specs.size(), 0);
  }
  probeHas.assign(c.probes.size(), 0);
  probeLast.assign(c.probes.size(), 0);
  wpos.assign(2 * c.activePoints.size(), 0);
  wgears.assign(c.gearIds.size(), 0);
  whousings.assign(c.motorAngleIds.size(), 0);
  for (auto& m : c.motors) {
    double a = 0;
    for (auto& t : m.terms) a = a + t.second * c.coordInitial[t.first];
    motorStart.push_back(a);
  }
}

double Env::period() const {
  double h = cfg.step;
  return std::max(1.0, std::round(1 / (cfg.rateHz * h))) * h;
}

void Env::reset(const double* params, const double* rates) {
  // RunCore.reset: parameters as derived, then those given; a fresh simulator
  sim.sys.params = cfg.params;
  for (size_t i = 0; i < cfg.paramIndex.size(); i++)
    if (!std::isnan(params[i])) sim.sys.params[cfg.paramIndex[i]] = params[i];
  sim.clear();
  if (cfg.hasDesignRates) {
    sim.qd = cfg.designRates;
    sim.project();
  }
  sim.setControllers();
  // HeadlessEnv.reset: the rates given
  bool any = false;
  for (size_t i = 0; i < cfg.rateIndex.size(); i++)
    if (!std::isnan(rates[i])) {
      sim.qd[cfg.rateIndex[i]] = rates[i];
      any = true;
    }
  if (any) sim.project();
  std::fill(probeHas.begin(), probeHas.end(), 0);
  failed = false;
  flags = 0;
  // ChipBank.restart: wires whole, angles unwrapped afresh, ticking from now
  std::fill(snapped.begin(), snapped.end(), 0);
  std::fill(ratio.begin(), ratio.end(), 0.0);
  for (auto& u : unwrapHas) std::fill(u.begin(), u.end(), 0);
  next = sim.t;
  advance();
}

void Env::step(const double* write) {
  flags = failed ? 1 : 0;
  if (failed) return;
  // ChipBank.finish: the commands (ChipIO.apply), then the next tick
  for (size_t i = 0; i < cfg.writes.size(); i++) {
    double v = write[i];
    const WriteTarget& w = cfg.writes[i];
    if (!std::isfinite(v) || snapped[w.wire]) continue;
    if (w.kind == 0) sim.setMotorTorque(w.gear, std::max(-w.max, std::min(w.max, v)));
    else
      for (auto& c : sim.controllers)
        if (c.motor == w.gear) {
          c.target = v * quantityScale(c.sensor.quantity);
          break;
        }
  }
  double h = cfg.step;
  double p = period();
  double t = next + p;
  while (t <= sim.t + h / 2) t += p;
  next = t;
  advance();
}

void Env::advance() {
  double h = cfg.step;
  for (;;) {
    checkWires();
    if (sim.t + h / 2 >= next) {
      readTick();
      break;
    }
    bool ok = sim.step(h);
    if (ok)
      for (double v : sim.qd)
        if (!std::isfinite(v)) ok = false;
    if (!ok) {
      failed = true;
      flags |= 1;
      break;
    }
  }
  readProbes();
}

double Env::coord(int id, int axis) const {
  auto it = sim.pointIdx.find(id);
  if (it != sim.pointIdx.end()) return wpos[2 * it->second + axis];
  auto d = cfg.drawn.find(id);
  return d == cfg.drawn.end() ? 0 : axis == 0 ? d->second.first : d->second.second;
}

// anchors.ts placeAnchor, at the wire monitor's pose
void Env::place(const Anchor& a, double* out) const {
  switch (a.kind) {
    case 4:
      out[0] = a.x;
      out[1] = a.y;
      return;
    case 3:
      out[0] = coord(a.id, 0);
      out[1] = coord(a.id, 1);
      return;
    case 0: {
      double ax = coord(a.a, 0), ay = coord(a.a, 1);
      double dx = coord(a.b, 0) - ax, dy = coord(a.b, 1) - ay;
      double L = jsHypot(dx, dy);
      if (L == 0) L = 1;
      dx = dx / L;
      dy = dy / L;
      out[0] = ax + a.u * dx - a.v * dy;
      out[1] = ay + a.u * dy + a.v * dx;
      return;
    }
    default: {
      double t = 0;
      if (a.kind == 1) {
        int i = sim.gearSlot(a.gear);
        t = i >= 0 ? wgears[i] : 0;
      } else
        for (size_t i = 0; i < cfg.motorAngleIds.size(); i++)
          if (cfg.motorAngleIds[i] == a.gear) t = whousings[i];
      double c = std::cos(t), s = std::sin(t);
      out[0] = coord(a.center, 0) + a.u * c - a.v * s;
      out[1] = coord(a.center, 1) + a.u * s + a.v * c;
    }
  }
}

// WireMonitor.check, and ChipBank.snap's cutting off
void Env::checkWires() {
  if (cfg.wires.empty()) return;
  Simulator& s = const_cast<Simulator&>(sim);
  s.sys.eval("pos", sim.q.data(), nullptr, wpos.data());
  if (!wgears.empty()) s.sys.eval("gearAngles", sim.q.data(), nullptr, wgears.data());
  if (!whousings.empty()) s.sys.eval("motorAngles", sim.q.data(), nullptr, whousings.data());
  for (size_t i = 0; i < cfg.wires.size(); i++) {
    const Wire& w = cfg.wires[i];
    if (snapped[i]) {
      ratio[i] = std::numeric_limits<double>::infinity();
      continue;
    }
    place(w.chip, &anchorXY[0]);
    place(w.end, &anchorXY[2]);
    double r = jsHypot(anchorXY[2] - anchorXY[0], anchorXY[3] - anchorXY[1]) / std::max(w.length, 1e-9);
    ratio[i] = r;
    if (r > 1) {
      snapped[i] = 1;
      ratio[i] = std::numeric_limits<double>::infinity();
      cutOff((int)i);
      flags |= 2;
    }
  }
}

void Env::cutOff(int wire) {
  for (auto& w : cfg.writes)
    if (w.kind == 0 && w.wire == wire) sim.setMotorTorque(w.gear, 0);
}

// ChipIO.read, at a tick
void Env::readTick() {
  sim.prepare(sim.q.data());
  size_t k = 0;
  for (size_t r = 0; r < cfg.reads.size(); r++) {
    const ReadSource& src = cfg.reads[r];
    int size = cfg.readSizes[r];
    double* out = &obs[k];
    k += size;
    if (snapped[src.wire]) {
      std::fill(out, out + size, NaN);
      continue;
    }
    if (src.kind == 0) {
      int m = sim.motorIndex(src.gear);
      if (m < 0) {
        std::fill(out, out + size, 0.0);
        continue;
      }
      double p = -motorStart[m], v = 0;
      for (auto& t : cfg.motors[m].terms) {
        p += t.second * sim.q[t.first];
        v += t.second * sim.qd[t.first];
      }
      out[0] = p;
      out[1] = v;
      out[2] = sim.motorTorque(m, sim.qd.data());
    } else if (src.kind == 1) {
      const Controller* c = nullptr;
      for (auto& x : sim.controllers)
        if (x.motor == src.gear) {
          c = &x;
          break;
        }
      if (!c) {
        std::fill(out, out + size, 0.0);
        continue;
      }
      double s = quantityScale(c->sensor.quantity);
      out[0] = c->y / s;
      out[1] = c->target / s;
      out[2] = c->e / s;
      out[3] = c->u;
    } else {
      for (size_t f = 0; f < src.specs.size(); f++) {
        bool has = unwrapHas[r][f];
        out[f] = src.specs[f].valid ? sim.read(src.specs[f], sim.qd.data(), has, unwrapLast[r][f], row).value : 0;
        unwrapHas[r][f] = has;
      }
    }
  }
}

// ProbeReader.read
void Env::readProbes() {
  bool prepared = false, haveEnergy = false;
  double T = 0, V = 0;
  for (size_t i = 0; i < cfg.probes.size(); i++) {
    const Probe& p = cfg.probes[i];
    switch (p.kind) {
      case 0: {
        if (!p.spec.valid) {
          probe[i] = 0;
          break;
        }
        if (!prepared) {
          sim.prepare(sim.q.data());
          prepared = true;
        }
        bool has = probeHas[i];
        probe[i] = sim.read(p.spec, sim.qd.data(), has, probeLast[i], row).value;
        probeHas[i] = has;
        break;
      }
      case 1:
      case 2:
      case 3:
        if (!haveEnergy) {
          sim.sys.energy(sim.q.data(), sim.qd.data(), T, V);
          V = V + sim.contactEnergy();  // (Simulator.energy: V with what the contacts store)
          haveEnergy = true;
        }
        probe[i] = p.kind == 1 ? T : p.kind == 2 ? V : T + V;
        break;
      case 4:
        probe[i] = sim.contactCount();
        break;
      case 5: {
        double r = 0;
        for (size_t w = 0; w < cfg.wires.size(); w++)
          if (cfg.wires[w].id == p.wire) r = snapped[w] ? std::numeric_limits<double>::infinity() : ratio[w];
        probe[i] = r;
        break;
      }
      default:
        probe[i] = sim.t;
    }
  }
}

void Env::block(double* out) const {
  out[0] = sim.t;
  out[1] = flags;
  std::copy(obs.begin(), obs.end(), out + 2);
  std::copy(probe.begin(), probe.end(), out + 2 + obs.size());
}

// ---- Batch ----

Batch::Batch(Config c, int n, int t) : cfg(std::move(c)), threads(std::max(1, t)) {
  for (int i = 0; i < n; i++) envs.emplace_back(new Env(cfg));
}

namespace {
template <class F>
void spread(int count, int threads, F f) {
  int k = std::min(threads, count);
  if (k <= 1) {
    for (int i = 0; i < count; i++) f(i);
    return;
  }
  std::vector<std::thread> pool;
  for (int w = 0; w < k; w++)
    pool.emplace_back([&, w]() {
      for (int i = w; i < count; i += k) f(i);
    });
  for (auto& th : pool) th.join();
}
}  // namespace

void Batch::reset(const std::vector<int>& which, const double* params, const double* rates, double* out) {
  size_t P = cfg.paramIndex.size(), R = cfg.rateIndex.size();
  size_t B = envs[0]->blockSize();
  spread((int)which.size(), threads, [&](int r) {
    Env& e = *envs.at(which[r]);
    e.reset(params + r * P, rates + r * R);
    e.block(out + r * B);
  });
}

void Batch::step(const double* commands, double* out) {
  size_t W = cfg.writes.size();
  size_t B = envs[0]->blockSize();
  spread((int)envs.size(), threads, [&](int i) {
    envs[i]->step(commands + i * W);
    envs[i]->block(out + i * B);
  });
}

}  // namespace linkage
