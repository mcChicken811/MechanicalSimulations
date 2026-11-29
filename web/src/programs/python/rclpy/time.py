"""rclpy.time.Time, in nanoseconds."""

from .duration import Duration


class Time:
    """A point in simulated time, in nanoseconds: `Time(seconds=…)`; less a `Time` is a `Duration`."""

    def __init__(self, *, seconds=0, nanoseconds=0, clock_type=1):
        self._ns = int(round(seconds * 1e9)) + int(nanoseconds)
        self.clock_type = clock_type

    @property
    def nanoseconds(self):
        """The time (ns), an int."""
        return self._ns

    def seconds_nanoseconds(self):
        """`(seconds, nanoseconds)`: whole seconds and the rest (ns)."""
        return self._ns // 1_000_000_000, self._ns % 1_000_000_000

    def to_msg(self):
        """As a `builtin_interfaces.msg.Time` (for a message's `header.stamp`)."""
        from builtin_interfaces.msg import Time as TimeMsg

        s, ns = self.seconds_nanoseconds()
        return TimeMsg(sec=s, nanosec=ns)

    @classmethod
    def from_msg(cls, msg, clock_type=1):
        """From a `builtin_interfaces.msg.Time`."""
        return cls(seconds=msg.sec, nanoseconds=msg.nanosec, clock_type=clock_type)

    def __add__(self, other):
        if isinstance(other, Duration):
            return Time(nanoseconds=self._ns + other.nanoseconds, clock_type=self.clock_type)
        return NotImplemented

    __radd__ = __add__

    def __sub__(self, other):
        if isinstance(other, Time):
            return Duration(nanoseconds=self._ns - other._ns)
        if isinstance(other, Duration):
            return Time(nanoseconds=self._ns - other.nanoseconds, clock_type=self.clock_type)
        return NotImplemented

    def __eq__(self, o):
        return isinstance(o, Time) and self._ns == o._ns

    def __lt__(self, o):
        return self._ns < o._ns

    def __le__(self, o):
        return self._ns <= o._ns

    def __gt__(self, o):
        return self._ns > o._ns

    def __ge__(self, o):
        return self._ns >= o._ns

    def __hash__(self):
        return hash(self._ns)

    def __repr__(self):
        return f"Time(nanoseconds={self._ns})"
