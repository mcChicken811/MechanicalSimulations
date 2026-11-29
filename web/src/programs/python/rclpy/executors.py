"""Executors: a chip has one, which runs its nodes' callbacks at its ticks."""

import _linkage_host as _host


class Executor:
    def __init__(self, *, context=None, **kw):
        self._nodes = []

    def add_node(self, node):
        """Run a node's callbacks with this executor's."""
        self._nodes.append(node)
        return True

    def remove_node(self, node):
        if node in self._nodes:
            self._nodes.remove(node)

    def get_nodes(self):
        return list(self._nodes)

    def spin(self):
        """As `rclpy.spin`: end the script here; the chip runs the callbacks at its ticks."""
        raise _host.SpinExit()

    def spin_once(self, timeout_sec=None):
        raise _host.SpinExit()

    def shutdown(self, timeout_sec=None):
        return True


class SingleThreadedExecutor(Executor):
    pass


class MultiThreadedExecutor(Executor):
    def __init__(self, num_threads=None, **kw):
        super().__init__(**kw)


class ExternalShutdownException(Exception):
    pass
