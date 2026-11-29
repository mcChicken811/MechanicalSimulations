"""rclpy.duration.Duration, in nanoseconds."""


class Duration:
    def __init__(self, *, seconds=0, nanoseconds=0):
        self._ns = int(round(seconds * 1e9)) + int(nanoseconds)

    @property
    def nanoseconds(self):
        return self._ns

    def to_msg(self):
        from builtin_interfaces.msg import Duration as DurationMsg

        return DurationMsg(sec=self._ns // 1_000_000_000, nanosec=self._ns % 1_000_000_000)

    @classmethod
    def from_msg(cls, msg):
        return cls(seconds=msg.sec, nanoseconds=msg.nanosec)

    def __add__(self, o):
        return Duration(nanoseconds=self._ns + o._ns) if isinstance(o, Duration) else NotImplemented

    def __sub__(self, o):
        return Duration(nanoseconds=self._ns - o._ns) if isinstance(o, Duration) else NotImplemented

    def __mul__(self, k):
        return Duration(nanoseconds=round(self._ns * k))

    def __eq__(self, o):
        return isinstance(o, Duration) and self._ns == o._ns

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
        return f"Duration(nanoseconds={self._ns})"
