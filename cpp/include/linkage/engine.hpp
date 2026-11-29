// The C++ training engine: a mechanism package's environments, stepped as the app's TypeScript
// simulator steps them (web/src/mechanics/simulate.ts, run/RunCore.ts, chips/ChipBank.ts,
// headless/HeadlessEnv.ts), from the equations as tables (run/tables.ts). Every operation is in
// the same order as the TypeScript, and the build keeps the compiler from fusing multiplies and
// adds, so the results agree with the Node engine (the conformance tests say how closely).
//
// Everything the app simulates is covered: ground contact (joints, rims, bars across peaks), slider
// end stops, propellers, friction (and the heat it makes), the fixed-step integrators and RK45
// (forces.cpp). Not here: bars breaking (the app's setting, which training leaves off), the pull of
// the mouse, sound.
#pragma once

#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace linkage {

// ---- the equations, as tables ----

struct AtomTable {
  std::vector<uint8_t> kind;  // 0 a variable, 1 sin, 2 cos
  std::vector<uint32_t> argStart, argVar;
  std::vector<double> argCoef;
};

struct TermTable {
  std::vector<uint32_t> outStart, factorStart, factorAtom, factorPow;
  std::vector<double> termCoef;
  std::vector<uint32_t> atomsUsed;  // the atoms its terms use (computed here, per set, as each compiled function does)
  size_t outputs() const { return outStart.empty() ? 0 : outStart.size() - 1; }
};

struct Tables {
  AtomTable atoms;
  std::map<std::string, TermTable> sets;
};

// ---- what the engine is given ----

enum Quantity { X = 0, Y, ANGLE, VX, VY, OMEGA, SPIN };

// How a quantity is read (mechanics/simulate.ts SensorSpec): on a joint, a bar's two joints, or a gear.
struct SensorSpec {
  bool valid = false;
  int quantity = X;
  int point = -1, a = -1, b = -1, gear = -1, center = -1;
  double angle0 = 0;
};

struct Spring { int k, rest; bool tensionOnly; };

struct Motor {
  int id;
  std::vector<std::pair<int, double>> terms;  // (coordinate, coefficient)
  int tau, b;                                 // parameter indices (b −1: constant torque)
};

struct ControllerSpec {
  int motor;
  SensorSpec sensor;
  double kp, ki, kd, max, target;
  int direction;  // 0 auto, 1 forward, −1 reverse
};

// A point fixed on something (mechanics/chips/anchors.ts).
struct Anchor {
  int kind = 4;  // 0 bar, 1 gear, 2 housing, 3 point, 4 world
  int a = -1, b = -1, center = -1, gear = -1, id = -1;
  double u = 0, v = 0, x = 0, y = 0;
};

struct Wire { int id; double length; Anchor chip, end; std::string name; };

struct ReadSource { int kind; int wire; int gear; std::vector<SensorSpec> specs; };  // 0 motor, 1 PID, 2 a part
struct WriteTarget { int kind; int wire; int gear; double max; };                    // 0 motor, 1 PID

struct Probe { int kind; SensorSpec spec; int wire = -1; };  // 0 quantity, 1 T, 2 V, 3 E, 4 contacts, 5 stretch, 6 time

// The ground's terrain (mechanics/simulate.ts Terrain): waypoints sorted by x, level beyond the ends.
struct Segment { double x0, y0, x1, y1, tx, ty, nx, ny, L, s; };
struct Terrain {
  std::vector<double> xs, ys, s0;
  std::vector<Segment> segs;                    // the level run in, the segments, the level run out
  std::vector<std::pair<double, double>> peaks; // convex corners (GroundContact.terrainPeaks)
  void build(const std::vector<double>& x, const std::vector<double>& y);
  // the segment under x: its start, direction t, normal n and arc length at its start
  void at(double x, double& x0, double& y0, double& tx, double& ty, double& nx, double& ny, double& s) const;
};

struct Ground { bool on = false; double restitution = 0, friction = 0, zeta = 0; Terrain terrain; };

// A joint's bodies, for friction (mechanics/derive.ts JointBodies), as point indices and coordinates.
struct JointBodies {
  int point;
  std::vector<std::pair<int, int>> bars;  // each bar's two ends
  std::vector<int> gears;                  // each turning gear's coordinate (−1: none)
  bool ground;
  bool hasRail;
  double rail;
};

struct SliderStop { int joint; bool hasMin, hasMax; double min, max, restitution, zeta; };

struct Propeller { int id, center, spin, hub; double radius, angle0, rho, ct, cq, j0, ch, hand; };  // center: point index (−1 none); hub: index in gearIds

struct Disk { int gear, point, phi; double radius; };  // a gear or wheel rim that touches the ground

struct PeakBar { int ia, ib, link; };  // a bar's two ends (point indices), for the terrain's peaks

struct Friction { bool on = false; double pin = 0, rail = 0, mesh = 0; };

// A force captured for the record of a frame (mechanics/simulate.ts PointLoad).
struct PointLoad { int type; double x, y; int onKind, onId; double fx, fy; };  // type 0 contact, 1 air; onKind 0 node, 1 link, 2 gear

struct Config {
  int n = 0, nc = 0;
  std::vector<double> params, coordInitial, designRates;
  bool hasDesignRates = false;
  std::shared_ptr<const Tables> tables;
  std::vector<Spring> springs;
  std::vector<Motor> motors;
  std::vector<int> gearIds, gearCoord, motorAngleIds, activePoints;
  std::map<int, std::pair<double, double>> drawn;  // every joint as drawn (for joints the run does not move)
  double damping = 0, step = 0.001, tolerance = 1e-6;
  int integrator = 4;  // 0 euler, 1 midpoint, 2 heun, 3 rk3, 4 rk4, 5 symplectic Euler, 6 Verlet, 7 RK45
  std::vector<int> pointIds;  // joint id by point index
  Ground ground;
  Friction friction;
  std::vector<JointBodies> joints;
  int meshes = 0;
  std::vector<SliderStop> stops;
  std::vector<Propeller> propellers;
  std::vector<Disk> disks;
  std::vector<PeakBar> bars;
  std::vector<ControllerSpec> controllers;
  double rateHz = 100;
  std::vector<Wire> wires;
  std::vector<ReadSource> reads;
  std::vector<int> readSizes;
  std::vector<WriteTarget> writes;
  std::vector<Probe> probes;
  std::vector<int> paramIndex, rateIndex;  // what a reset may set: parameters, and coordinates' initial rates
};

// ---- the simulator ----

struct Controller : ControllerSpec {
  double integral = 0, y = 0, e = 0, u = 0, dFilt = 0;
  int sign = 0, detected = 0;
  bool hasPrevY = false, hasLastAngle = false;
  double prevY = 0, lastAngle = 0;
};

// The damping ratio whose clamped contact has restitution e (mechanics/simulate.ts dampingRatio).
double dampingRatio(double e);

// Math.hypot as V8 computes it (scaled, with Kahan summation): the C library's differs in the last bit.
double jsHypot(double a, double b);

// The equations evaluated from the tables, with this environment's own parameters.
class System {
 public:
  explicit System(const Config& c);
  int n, nc;
  std::vector<double> params;
  void eval(const char* set, const double* q, const double* qd, double* out);
  void mass(const double* q, double* M);
  void force(const double* q, const double* qd, double* f);
  double springEnergy(const double* q);
  void energy(const double* q, const double* qd, double& T, double& V);

 private:
  const Config& cfg;
  std::vector<double> vars, atoms, massBuf, springBuf, zeros;
};

class Simulator {
 public:
  explicit Simulator(const Config& c);
  const Config& cfg;
  System sys;
  int n, nc;
  std::vector<double> q, qd;
  double t = 0, motorWork = 0, airWork = 0, dissipated = 0;
  std::vector<Controller> controllers;
  std::vector<double> motorStiff;
  int motorCheck = 0;
  std::vector<double> pos, jac, gears, housings;
  std::map<int, int> pointIdx;  // joint id → index in activePoints
  int gearSlot(int id) const;   // index in gearIds, or −1
  int motorIndex(int id) const; // index in motors, or −1

  bool step(double h);
  bool accelerations(const double* q, const double* qd, double* out, int stage);
  // back to a new simulator's state (RunCore.fresh), keeping the buffers
  void clear();
  double contactEnergy();
  int contactCount() const;
  // the forces of the last accelerations(…, −1) with capture on (Simulator.snapshot)
  bool capture = false;
  std::vector<PointLoad> captured;
  std::vector<std::pair<int, double>> capturedStops;  // (joint, push along the rail)
  void project();
  double response(const double* q, const double* g, const double* row);
  double motorTorque(int k, const double* qd) const;
  void setMotorTorque(int gear, double tau);
  void setControllers();
  void runControllers(double h);
  double constraintError();
  // sensors (mechanics/simulate/Sensors.ts)
  void prepare(const double* q);
  struct Reading { double value; bool hasRate; double rate; bool hasRow; };
  Reading read(const SensorSpec& s, const double* qd, bool& hasLast, double& last, std::vector<double>& row);

 private:
  std::vector<double> M, f, K, rhs, Phi, PhiQ, gam, JJt, mu, K2, r2;
  std::vector<std::vector<double>> stageV, stageA;
  std::vector<double> q0, v0, tq, tv, stageMotorPower, sensorRow;
  bool solveKKT(const double* q, const double* qd, double eps);
  void limitMotorDamping(double h);
  bool finishStep(double h, const std::vector<double>& w);
  // the integrators (mechanics/simulate/Stepper.ts)
  double adaptiveDt = 0;
  bool rkStep(double h);
  bool tableauStep(const std::vector<std::vector<double>>& a, const std::vector<double>& b, double h);
  bool adaptiveStep(double h);
  // gᵀ A g with M as accelerations last filled it (Simulator.mobility)
  double mobility(const double* q, const double* g);
  // friction (simulate/FrictionHeat.ts)
  std::vector<double> power, meshBuf;
  std::vector<std::vector<double>> stagePower, bodyGrad;
  void applyFriction(const double* q, const double* qd, double* f, double* power);
  void updateHeat(double h, const std::vector<double>& w);
  // propellers (simulate/Propellers.ts)
  std::vector<double> stageAirPower, propGears;
  void applyPropellers(const double* q, const double* qd, double* f, int stage);
  // ground contact (simulate/GroundContact.ts)
  struct Contact { bool on = false; double mn = 0, mt = 0; bool hasAnchor = false; double anchor = 0; bool fresh = false; };
  struct Feature { long long key; double gap, nx, ny, along; };
  std::vector<Contact> contacts;
  std::map<long long, Contact> diskContacts;
  std::map<long long, double> peakContacts;
  std::vector<double> Jn, Jt, stageContactPower;
  std::vector<Feature> features;
  double contactGeometry(int point, double& along, double& nx, double& ny, double& tx, double& ty);
  void diskFeatures(int k, double margin, std::vector<Feature>& out);
  void diskJacobians(int k, double nx, double ny);
  void contactForce(const Contact& st, double delta, double vn, double vt, double along, bool rolling, double& Fn, double& Ft, double& loss) const;
  void applyContacts(const double* q, const double* qd, double* f, int stage);
  double applyPeaks(const double* q, const double* qd, double* f);
  template <class F> void peakDepths(F each);
  void updateContacts(double h, const std::vector<double>& w);
  bool nearGround(double h);
  // slider end stops (simulate/SliderStops.ts)
  std::vector<double> stopBuf, stopMass, stopGrad;
  std::vector<char> stopHas, stopFresh;
  void stopDepths(int k, double* delta, double* push) const;
  void applyStops(const double* q, const double* qd, double* f, int stage);
  bool updateStops(double h);
  double pointRow(int pid, int axis, double w, std::vector<double>& row);
  void applyDirection(Controller& c);
};

// ---- one training environment (headless/HeadlessEnv.ts) ----

class Env {
 public:
  explicit Env(const Config& c);
  // a new episode: parameters and initial rates (NaN: as designed), run to the chip's first tick
  void reset(const double* params, const double* rates);
  // the chip's commands (NaN: none) for the tick it waits at; run to its next tick
  void step(const double* write);
  // the block: t, flags, observation, probes
  void block(double* out) const;
  size_t blockSize() const { return 2 + obs.size() + probe.size(); }
  Simulator sim;
  std::vector<double> obs, probe;
  int flags = 0;

 private:
  const Config& cfg;
  double next = 0;
  bool failed = false;
  std::vector<char> snapped;
  std::vector<double> anchorXY;
  std::vector<std::vector<char>> unwrapHas;
  std::vector<std::vector<double>> unwrapLast;
  std::vector<char> probeHas;
  std::vector<double> probeLast, row, ratio, wpos, wgears, whousings;
  std::vector<double> motorStart;
  double period() const;
  void advance();
  void checkWires();
  void readTick();
  void readProbes();
  void cutOff(int wire);
  double coord(int id, int axis) const;
  void place(const Anchor& a, double* out) const;
};

// Environments stepped together, in threads.
class Batch {
 public:
  Batch(Config c, int envs, int threads);
  Batch(const Batch&) = delete;  // its environments refer to its config: never copied or moved
  Batch& operator=(const Batch&) = delete;
  Config cfg;
  std::vector<std::unique_ptr<Env>> envs;
  int threads;
  void reset(const std::vector<int>& which, const double* params, const double* rates, double* out);
  void step(const double* commands, double* out);
};

}  // namespace linkage
