"""linkage_msgs: Linkage Lab's own messages (SI units). (The editor's view of `__init__.py`: the
fields, their types and defaults.)"""

from _msg import Message
from std_msgs.msg import Header

class BodyState(Message):
    """A part's state in the plane (`<wire>/state`). Fields a part does not have (a joint's angle, a
    bar's spin) are NaN."""
    header: Header
    x: float
    """Position, x (m)."""
    y: float
    """Position, y (m)."""
    theta: float
    """Angle (rad), anticlockwise; NaN for a joint."""
    vx: float
    """Velocity, x (m/s)."""
    vy: float
    """Velocity, y (m/s)."""
    omega: float
    """Angular velocity (rad/s), anticlockwise; NaN for a joint."""
    spin: float
    """A propeller's spin (rad/s); NaN for other parts."""
    def __init__(self, *, header: Header = Header(), x: float = nan, y: float = nan, theta: float = nan, vx: float = nan, vy: float = nan, omega: float = nan, spin: float = nan) -> None: ...

class PidState(Message):
    """A PID controller's state (`<wire>/state`), in its quantity's SI unit."""
    header: Header
    measurement: float
    """What it measures now."""
    target: float
    """What it aims for."""
    error: float
    """target − measurement."""
    output: float
    """The torque it applies (N·m)."""
    def __init__(self, *, header: Header = Header(), measurement: float = nan, target: float = nan, error: float = nan, output: float = nan) -> None: ...

class WireStatus(Message):
    """Which of the chip's wires are connected (`wire_status`): sent at the first tick, and when one snaps."""
    header: Header
    names: list[str]
    """Each wire's name, in the chip's order."""
    connected: list[bool]
    """Whether each is connected."""
    snapped: list[str]
    """The wires that snapped at this tick."""
    def __init__(self, *, header: Header = Header(), names: list[str] = [], connected: list[bool] = [], snapped: list[str] = []) -> None: ...

class KeyEvent(Message):
    """A key pressed or released on the page (`/keyboard`, one topic for every chip), while the run
    goes and the drawing has the keys: one message per press and per release (not the keyboard's
    repeats), at the chip's next tick."""
    header: Header
    key: str
    """The key: `'w'` (letters in lower case, Shift or not), `'1'`, `'space'`, `'ArrowUp'`, `'Enter'`."""
    code: str
    """The physical key, whatever the layout: `'KeyW'`, `'Digit1'`, `'Space'`, `'ArrowUp'`."""
    down: bool
    """True when pressed, False when released."""
    pressed: list[str]
    """The keys held after this event, by `key`."""
    def __init__(self, *, header: Header = Header(), key: str = "", code: str = "", down: bool = False, pressed: list[str] = []) -> None: ...
