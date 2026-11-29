"""sensor_msgs: a motor's state, as ros2_control gives an effort-driven joint's (one joint: lists of one)."""

from _msg import message
from std_msgs.msg import Header

JointState = message("JointState", "sensor_msgs/JointState", {"header": Header, "name": list, "position": list, "velocity": list, "effort": list})
