cmake_minimum_required(VERSION 3.18)
project(linkage_engine LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(Python 3.11 COMPONENTS Interpreter Development.Module REQUIRED)
execute_process(COMMAND "${Python_EXECUTABLE}" -m nanobind --cmake_dir OUTPUT_STRIP_TRAILING_WHITESPACE OUTPUT_VARIABLE nanobind_ROOT)
find_package(nanobind CONFIG REQUIRED)

nanobind_add_module(linkage_engine NB_STATIC src/engine.cpp src/forces.cpp src/bindings.cpp)
target_include_directories(linkage_engine PRIVATE include)
# The same arithmetic as the TypeScript engine: no fused multiply-adds, no fast-math reassociation.
if(MSVC)
  target_compile_options(linkage_engine PRIVATE /fp:precise)
else()
  target_compile_options(linkage_engine PRIVATE -ffp-contract=off -fno-fast-math)
endif()
install(TARGETS linkage_engine LIBRARY DESTINATION .)
