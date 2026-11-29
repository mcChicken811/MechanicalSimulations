"""std_msgs: what a chip publishes to a motor or PID controller (Float64), and a few more for its own topics."""

from _msg import message
from builtin_interfaces.msg import Time

Float64 = message("Float64", "std_msgs/Float64", {"data": 0.0})
Float32 = message("Float32", "std_msgs/Float32", {"data": 0.0})
Int32 = message("Int32", "std_msgs/Int32", {"data": 0})
Int64 = message("Int64", "std_msgs/Int64", {"data": 0})
Bool = message("Bool", "std_msgs/Bool", {"data": False})
String = message("String", "std_msgs/String", {"data": ""})
Empty = message("Empty", "std_msgs/Empty", {})
Header = message("Header", "std_msgs/Header", {"stamp": Time, "frame_id": ""})
