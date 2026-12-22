# libmatchquickjs.so: the vendored quickjs-ng of crates/match-js/quickjs and the JNI file match.MatchQuickJs calls.
# An app names this file in its android.externalNativeBuild.cmake.path (docs/ADOPTION.md).
cmake_minimum_required(VERSION 3.18)
project(matchquickjs C)

set(QUICKJS ${CMAKE_CURRENT_LIST_DIR}/../../../../../crates/match-js/quickjs)

add_library(matchquickjs SHARED
  match_quickjs.c
  ${QUICKJS}/quickjs.c
  ${QUICKJS}/dtoa.c
  ${QUICKJS}/libregexp.c
  ${QUICKJS}/libunicode.c)
target_include_directories(matchquickjs PRIVATE ${QUICKJS})
target_compile_definitions(matchquickjs PRIVATE _GNU_SOURCE NDEBUG)
set_target_properties(matchquickjs PROPERTIES C_STANDARD 11 C_VISIBILITY_PRESET hidden)
# -O2 in an app's debug build too: at -O0 the engine is many times slower.
target_compile_options(matchquickjs PRIVATE -O2 -ffunction-sections -fdata-sections)
set_source_files_properties(match_quickjs.c PROPERTIES COMPILE_OPTIONS "-Wall;-Wextra;-Werror")

if(ANDROID)
  # 16 KB pages: Android 15 devices may have them, Google Play asks for them, and NDKs before 28 do not default to them.
  target_link_options(matchquickjs PRIVATE -Wl,--gc-sections -Wl,-z,max-page-size=16384)
  target_link_libraries(matchquickjs PRIVATE m)
endif()
