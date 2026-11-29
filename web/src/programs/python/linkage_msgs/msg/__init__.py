"""linkage_msgs: Linkage Lab's own messages (SI units). A part's state in the plane, a PID
controller's, which of the chip's wires are connected, and a key pressed or released. Fields a part does not have (a joint's
angle, a bar's spin) are NaN."""

from _msg import NAN, message
from std_msgs.msg import Header

BodyState = message("BodyState", "linkage_msgs/BodyState", {"header": Header, "x": NAN, "y": NAN, "theta": NAN, "vx": NAN, "vy": NAN, "omega": NAN, "spin": NAN})
PidState = message("PidState", "linkage_msgs/PidState", {"header": Header, "measurement": NAN, "target": NAN, "error": NAN, "output": NAN})
WireStatus = message("WireStatus", "linkage_msgs/WireStatus", {"header": Header, "names": list, "connected": list, "snapped": list})
KeyEvent = message("KeyEvent", "linkage_msgs/KeyEvent", {"header": Header, "key": "", "code": "", "down": False, "pressed": list})
