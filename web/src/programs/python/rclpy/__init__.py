"""rclpy as a chip runs it: nodes, publishers, subscriptions, timers, the clock, the logger and
parameters, on simulated time. `spin` ends the script while it loads, and the chip then calls the
node's callbacks at its ticks. What a chip does not support (services, actions) says so."""

import _linkage_host as _host

from . import logging  # noqa: F401
from .node import Node


class Context:
    """The chip's context: shutdown callbacks run at Reset."""

    def on_shutdown(self, callback):
        """Call `callback()` at Reset (code after `spin` does not run then)."""
        _host.chip().on_shutdown.append(callback)

    def ok(self):
        return ok()


_context = Context()


def init(args=None, *, context=None, domain_id=None, signal_handler_options=None):
    """Start rclpy (nothing to do on a chip; kept so scripts run unchanged)."""


def ok(*, context=None):
    """Whether the chip's nodes are running (False once `shutdown` is called in a callback)."""
    c = _host.current
    return c is None or not c.shut


def shutdown(*, context=None, uninstall_handlers=None):
    """While loading, nothing (the chip shuts down at Reset); in a callback, the chip's nodes stop."""
    c = _host.chip()
    if not c.loading:
        c.shut = True


try_shutdown = shutdown


def get_default_context():
    """The chip's context (`on_shutdown` callbacks run at Reset)."""
    return _context


def create_node(node_name, **kw):
    """A new node, as `Node(node_name, **kw)`."""
    return Node(node_name, **kw)


def spin(node=None, executor=None):
    """End the script here: the chip runs the node's callbacks at its ticks from now on."""
    raise _host.SpinExit()


def spin_once(node=None, *, executor=None, timeout_sec=None):
    """As `spin`: the chip calls the node's callbacks at its ticks from here on."""
    raise _host.SpinExit()


def spin_until_future_complete(node, future, executor=None, timeout_sec=None):
    raise _host.ChipFault("spin_until_future_complete: a chip has no futures (no services or actions); use rclpy.spin")


def get_global_executor():
    from .executors import SingleThreadedExecutor

    return SingleThreadedExecutor()
