// The C++ training engine: a mechanism package's environments, stepped as the app's TypeScript
// simulator steps them (web/src/mechanics/simulate.ts, run/RunCore.ts, chips/ChipBank.ts,
// headless/HeadlessEnv.ts), from the equations as tables (run/tables.ts). Every operation is in
// the same order as the TypeScript, and the build keeps the compiler from fusing multiplies and
// adds, so the results agree with the Node engine (the conformance tests say how closely).
//
// Not covered yet (a package using them is refused, to train on the Node engine instead): ground
// contact, slider end stops, propellers, friction and heat, the adaptive integrator (RK45).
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

struct Config {
  int n = 0, nc = 0;
  std::vector<double> params, coordInitial, designRates;
  bool hasDesignRates = false;
  std::shared_ptr<const Tables> tables;
  std::vector<Spring> springs;
  std::vector<Motor> motors;
  std::vector<int> gearIds, gearCoord, motorAngleIds, activePoints;
  std::map<int, std::pair<double, double>> drawn;  // every joint as drawn (for joints the run does not move)
  double damping = 0, step = 0.001;
  int integrator = 4;  // 0 euler, 1 midpoint, 2 heun, 3 rk3, 4 rk4, 5 symplectic Euler, 6 Verlet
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
  double t = 0, motorWork = 0;
  std::vector<Controller> controllers;
  std::vector<double> motorStiff;
  int motorCheck = 0;
  std::vector<double> pos, jac, gears, housings;
  std::map<int, int> pointIdx;  // joint id → index in activePoints
  int gearSlot(int id) const;   // index in gearIds, or −1
  int motorIndex(int id) const; // index in motors, or −1

  bool step(double h);
  bool accelerations(const double* q, const double* qd, double* out, int stage);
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
