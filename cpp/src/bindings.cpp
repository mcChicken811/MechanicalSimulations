// Python bindings (nanobind): `linkage_engine.Batch(config, envs, threads)`, the configuration a dict
// that python/linkage_lab/engines/cpp.py builds from a mechanism package.
#include <nanobind/nanobind.h>
#include <nanobind/ndarray.h>
#include <nanobind/stl/string.h>
#include <nanobind/stl/vector.h>

#include <cmath>
#include <set>

#include "linkage/engine.hpp"

namespace nb = nanobind;
using namespace linkage;

namespace {

template <class T>
std::vector<T> array(nb::handle h) {
  auto a = nb::cast<nb::ndarray<const T, nb::c_contig, nb::device::cpu>>(h);
  return std::vector<T>(a.data(), a.data() + a.size());
}

template <class T>
T get(nb::dict d, const char* key) {
  return nb::cast<T>(d[key]);
}

SensorSpec spec(nb::dict d) {
  SensorSpec s;
  s.valid = get<bool>(d, "valid");
  s.quantity = get<int>(d, "quantity");
  s.point = get<int>(d, "point");
  s.a = get<int>(d, "a");
  s.b = get<int>(d, "b");
  s.gear = get<int>(d, "gear");
  s.center = get<int>(d, "center");
  s.angle0 = get<double>(d, "angle0");
  return s;
}

Anchor anchor(nb::dict d) {
  Anchor a;
  a.kind = get<int>(d, "kind");
  a.a = get<int>(d, "a");
  a.b = get<int>(d, "b");
  a.center = get<int>(d, "center");
  a.gear = get<int>(d, "gear");
  a.id = get<int>(d, "id");
  a.u = get<double>(d, "u");
  a.v = get<double>(d, "v");
  a.x = get<double>(d, "x");
  a.y = get<double>(d, "y");
  return a;
}

Config config(nb::dict d) {
  Config c;
  c.n = get<int>(d, "n");
  c.nc = get<int>(d, "nc");
  c.params = get<std::vector<double>>(d, "params");
  c.coordInitial = get<std::vector<double>>(d, "coordInitial");
  c.designRates = get<std::vector<double>>(d, "designRates");
  c.hasDesignRates = get<bool>(d, "hasDesignRates");
  auto tables = std::make_shared<Tables>();
  nb::dict t = d["tables"];
  nb::dict at = t["atoms"];
  tables->atoms = {array<uint8_t>(at["kind"]), array<uint32_t>(at["argStart"]), array<uint32_t>(at["argVar"]), array<double>(at["argCoef"])};
  for (auto [name, value] : nb::cast<nb::dict>(t["sets"])) {
    nb::dict s = nb::cast<nb::dict>(value);
    TermTable tt{array<uint32_t>(s["outStart"]), array<uint32_t>(s["factorStart"]), array<uint32_t>(s["factorAtom"]), array<uint32_t>(s["factorPow"]), array<double>(s["termCoef"]), {}};
    std::set<uint32_t> used(tt.factorAtom.begin(), tt.factorAtom.end());
    tt.atomsUsed.assign(used.begin(), used.end());
    tables->sets[nb::cast<std::string>(name)] = std::move(tt);
  }
  c.tables = tables;
  for (nb::handle h : nb::cast<nb::list>(d["springs"])) {
    nb::dict s = nb::cast<nb::dict>(h);
    c.springs.push_back({get<int>(s, "k"), get<int>(s, "rest"), get<bool>(s, "tensionOnly")});
  }
  for (nb::handle h : nb::cast<nb::list>(d["motors"])) {
    nb::dict m = nb::cast<nb::dict>(h);
    Motor mo{get<int>(m, "id"), {}, get<int>(m, "tau"), get<int>(m, "b")};
    for (nb::handle th : nb::cast<nb::list>(m["terms"])) {
      nb::tuple tt = nb::cast<nb::tuple>(th);
      mo.terms.emplace_back(nb::cast<int>(tt[0]), nb::cast<double>(tt[1]));
    }
    c.motors.push_back(mo);
  }
  c.gearIds = get<std::vector<int>>(d, "gearIds");
  c.gearCoord = get<std::vector<int>>(d, "gearCoord");
  c.motorAngleIds = get<std::vector<int>>(d, "motorAngleIds");
  c.activePoints = get<std::vector<int>>(d, "activePoints");
  for (nb::handle h : nb::cast<nb::list>(d["drawn"])) {
    nb::tuple p = nb::cast<nb::tuple>(h);
    c.drawn[nb::cast<int>(p[0])] = {nb::cast<double>(p[1]), nb::cast<double>(p[2])};
  }
  c.damping = get<double>(d, "damping");
  c.step = get<double>(d, "step");
  c.integrator = get<int>(d, "integrator");
  for (nb::handle h : nb::cast<nb::list>(d["controllers"])) {
    nb::dict s = nb::cast<nb::dict>(h);
    c.controllers.push_back({get<int>(s, "motor"), spec(s["sensor"]), get<double>(s, "kp"), get<double>(s, "ki"), get<double>(s, "kd"), get<double>(s, "max"), get<double>(s, "target"), get<int>(s, "direction")});
  }
  c.rateHz = get<double>(d, "rateHz");
  for (nb::handle h : nb::cast<nb::list>(d["wires"])) {
    nb::dict w = nb::cast<nb::dict>(h);
    c.wires.push_back({get<int>(w, "id"), get<double>(w, "length"), anchor(w["chip"]), anchor(w["end"]), get<std::string>(w, "name")});
  }
  for (nb::handle h : nb::cast<nb::list>(d["reads"])) {
    nb::dict r = nb::cast<nb::dict>(h);
    ReadSource rs{get<int>(r, "kind"), get<int>(r, "wire"), get<int>(r, "gear"), {}};
    for (nb::handle sh : nb::cast<nb::list>(r["specs"])) rs.specs.push_back(spec(nb::cast<nb::dict>(sh)));
    c.reads.push_back(rs);
  }
  c.readSizes = get<std::vector<int>>(d, "readSizes");
  for (nb::handle h : nb::cast<nb::list>(d["writes"])) {
    nb::dict w = nb::cast<nb::dict>(h);
    c.writes.push_back({get<int>(w, "kind"), get<int>(w, "wire"), get<int>(w, "gear"), get<double>(w, "max")});
  }
  for (nb::handle h : nb::cast<nb::list>(d["probes"])) {
    nb::dict p = nb::cast<nb::dict>(h);
    c.probes.push_back({get<int>(p, "kind"), spec(p["spec"]), get<int>(p, "wire")});
  }
  c.paramIndex = get<std::vector<int>>(d, "paramIndex");
  c.rateIndex = get<std::vector<int>>(d, "rateIndex");
  return c;
}

using Out = nb::ndarray<nb::numpy, double, nb::ndim<2>>;

Out owned(size_t rows, size_t cols) {
  double* data = new double[rows * cols]();
  nb::capsule owner(data, [](void* p) noexcept { delete[] static_cast<double*>(p); });
  return Out(data, {rows, cols}, owner);
}

using In = nb::ndarray<const double, nb::c_contig, nb::device::cpu>;

}  // namespace

NB_MODULE(linkage_engine, m) {
  m.doc() = "Linkage Lab's C++ training engine (see python/linkage_lab/engines/cpp.py)";
  nb::class_<Batch>(m, "Batch")
      .def("__init__", [](Batch* b, nb::dict cfg, int envs, int threads) { new (b) Batch(config(cfg), envs, threads); })
      .def_prop_ro("block_size", [](const Batch& b) { return b.envs[0]->blockSize(); })
      .def(
          "reset",
          [](Batch& b, std::vector<int> which, In params, In rates) {
            Out out = owned(which.size(), b.envs[0]->blockSize());
            const double* p = params.data();
            const double* r = rates.data();
            double* o = out.data();
            {
              nb::gil_scoped_release release;
              b.reset(which, p, r, o);
            }
            return out;
          },
          "Start episodes in the environments `which` (parameters and rates per row; NaN as designed); their blocks.")
      .def(
          "step",
          [](Batch& b, In commands) {
            Out out = owned(b.envs.size(), b.envs[0]->blockSize());
            const double* c = commands.data();
            double* o = out.data();
            {
              nb::gil_scoped_release release;
              b.step(c, o);
            }
            return out;
          },
          "Every environment's commands (envs × writes); every environment's block.")
      .def(
          "state",
          [](Batch& b, int env) {
            Simulator& s = b.envs.at(env)->sim;
            std::vector<double> qdd(s.n, 0);
            if (!s.accelerations(s.q.data(), s.qd.data(), qdd.data(), -1)) std::fill(qdd.begin(), qdd.end(), std::nan(""));
            nb::list motors;
            for (size_t k = 0; k < b.cfg.motors.size(); k++) {
              nb::dict mo;
              mo["id"] = b.cfg.motors[k].id;
              mo["tau"] = s.motorTorque((int)k, s.qd.data());
              motors.append(mo);
            }
            nb::dict loads;
            loads["points"] = nb::list();
            loads["stops"] = nb::list();
            loads["motors"] = motors;
            double T, V;
            s.sys.energy(s.q.data(), s.qd.data(), T, V);
            nb::dict d;
            d["t"] = s.t;
            d["q"] = s.q;
            d["qd"] = s.qd;
            d["qdd"] = qdd;
            d["loads"] = loads;
            d["e"] = T + V;
            d["w"] = 0.0;
            d["wm"] = s.motorWork;
            d["wa"] = 0.0;
            d["phi"] = s.constraintError();
            return d;
          },
          "An environment's state as the app records a frame.");
}
