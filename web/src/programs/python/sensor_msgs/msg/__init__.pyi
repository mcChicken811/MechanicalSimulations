"""sensor_msgs: a motor's state, as ros2_control gives an effort-driven joint's. (The editor's view of
`__init__.py`: the fields, their types and defaults.)"""

from _msg import Message
from std_msgs.msg import Header

class JointState(Message):
    """A motor's state (`<wire>/state`): one joint, so each list holds one value."""
    header: Header
    name: list[str]
    """The motor wire's name: `["motor_g1"]`."""
    position: list[float]
    """The gear's turn in its housing (rad): `[angle]`."""
    velocity: list[float]
    """Its rate (rad/s): `[rate]`."""
    effort: list[float]
    """The torque the motor applies (N·m): `[torque]`."""
    def __init__(self, *, header: Header = Header(), name: list[str] = [], position: list[float] = [], velocity: list[float] = [], effort: list[float] = []) -> None: ...
