"""The chip's clocks: all of them simulated time."""

import _linkage_host as _host

from .time import Time


class ClockType:
    ROS_TIME = 1
    SYSTEM_TIME = 2
    STEADY_TIME = 3


class Clock:
    """A clock on simulated time."""

    def __init__(self, *, clock_type=ClockType.ROS_TIME):
        self.clock_type = clock_type

    def now(self):
        """Simulated time now, as a `Time`."""
        return Time(nanoseconds=round(_host.now() * 1e9), clock_type=self.clock_type)

    def sleep_for(self, *_a, **_k):
        """Refused: a chip's program cannot wait (use a timer)."""
        _host._sleep(0)

    sleep_until = sleep_for


ROSClock = Clock
