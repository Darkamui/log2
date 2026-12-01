cmake_minimum_required(VERSION 3.10)
project(log2probe C)

# mGBA 0.10.5 source lives in third_party (ignored by Git); clone it at the pinned tag.
set(MGBA_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../third_party/mgba-0.10.5" CACHE PATH "mGBA source tree")

# A minimal core: no frontends, no GL, no optional codecs. LIBMGBA_ONLY forces DISABLE_DEPS,
# so zlib/libpng are NOT linked even though USE_ZLIB/USE_PNG are set; Qt .ss0 (PNG) savestates
# are unwrapped to raw core states in Python instead (log2re/savestate.py).
foreach(opt BUILD_QT BUILD_SDL BUILD_SHARED BUILD_GL BUILD_GLES2 BUILD_GLES3 BUILD_PERF BUILD_TEST BUILD_SUITE
            BUILD_EXAMPLE BUILD_PYTHON BUILD_UPDATER USE_FFMPEG USE_LIBZIP USE_MINIZIP USE_SQLITE3 USE_ELF
            USE_LUA USE_LZMA USE_DISCORD_RPC USE_EDITLINE USE_GDB_STUB USE_EPOXY M_CORE_GB)
	set(${opt} OFF CACHE BOOL "" FORCE)
endforeach()
foreach(opt BUILD_STATIC M_CORE_GBA USE_ZLIB USE_PNG USE_DEBUGGERS)
	set(${opt} ON CACHE BOOL "" FORCE)
endforeach()
set(LIBMGBA_ONLY ON CACHE BOOL "" FORCE)

add_subdirectory("${MGBA_SOURCE_DIR}" mgba EXCLUDE_FROM_ALL)

add_executable(log2probe log2probe.c)
target_link_libraries(log2probe PRIVATE mgba)
target_include_directories(log2probe PRIVATE "${MGBA_SOURCE_DIR}/include" "${CMAKE_BINARY_DIR}/mgba/include")
# Struct layouts depend on the library's feature defines; reuse them exactly.
get_directory_property(MGBA_DIR_DEFS DIRECTORY "${MGBA_SOURCE_DIR}" COMPILE_DEFINITIONS)
get_target_property(MGBA_TARGET_DEFS mgba COMPILE_DEFINITIONS)
target_compile_definitions(log2probe PRIVATE ${MGBA_DIR_DEFS} ${MGBA_TARGET_DEFS})
if(MSVC)
	# Implicit declarations truncate 64-bit pointers; make them hard errors.
	target_compile_options(log2probe PRIVATE /we4013)
endif()
