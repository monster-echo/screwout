cmake_minimum_required(VERSION 3.8)

set(CMAKE_SYSTEM_NAME iOS)
set(APP_NAME "ScrewOutSweetJam"  CACHE STRING "Project Name")

project(${APP_NAME} CXX)

set(CC_PROJECT_DIR ${CMAKE_CURRENT_LIST_DIR})
set(CC_UI_RESOURCES)
set(CC_PROJ_SOURCES)
set(CC_ASSET_FILES)
set(CC_COMMON_SOURCES)
set(CC_ALL_SOURCES)

include(${CC_PROJECT_DIR}/../common/CMakeLists.txt)

# AdMob bridge (ARC enabled)
list(APPEND CC_PROJ_SOURCES
    ${CC_PROJECT_DIR}/AdMobBridge.mm
)
set_source_files_properties(${CC_PROJECT_DIR}/AdMobBridge.mm PROPERTIES COMPILE_FLAGS "-fobjc-arc")

set(EXECUTABLE_NAME ${APP_NAME}-mobile)

cc_ios_before_target(${EXECUTABLE_NAME})
add_executable(${EXECUTABLE_NAME} ${CC_ALL_SOURCES})
cc_ios_after_target(${EXECUTABLE_NAME})

if(IOS)
    target_link_libraries(${EXECUTABLE_NAME} "-framework AppTrackingTransparency")
endif()
