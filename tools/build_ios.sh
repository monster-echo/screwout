#!/usr/bin/env bash
# Build an App Store IPA for Screw Out: Sweet Jam.
#
#   STAGE=ipa  ./tools/build_ios.sh   # full: Cocos -> Pods -> Xcode -> archive -> IPA
#   STAGE=sim  ./tools/build_ios.sh   # CI dry run: unsigned compile
#   STAGE=xcode ./tools/build_ios.sh  # stop after the Xcode project exists
#
# Flow (proven JellyCube 3D pipeline, minus the haptics/scene bridges):
# Cocos Creator CLI generates the Xcode project from
# tools/build-config-ios.json. The AdMob ObjC bridge (native/ios/admob) is
# appended to the native/engine/ios template CMakeLists (its source list is
# explicit, no glob), rebuilt once so the new source lands in the project,
# and GoogleMobileAds comes in through CocoaPods. The archived Info.plist
# already inherits GADApplicationIdentifier and measurement settings from
# native/engine/ios/Info.plist; we re-assert them anyway, plus the portrait
# lock and encryption flag. -exportArchive re-signs with the distribution
# identity, then tools/ios/PrivacyInfo.xcprivacy + single-size App Store
# icons are injected into the .app and the bundle re-signed.
#
# Needs: Cocos Creator 3.8.6 (COCOS env), Xcode, CocoaPods, an Apple
# Distribution certificate for the team, and an ASC API key for
# -allowProvisioningUpdates. release.env (git-ignored) carries the secrets.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

bash "$ROOT/tools/sync_game_brand.sh" ios

if [[ -f "$ROOT/release.env" ]]; then
	# shellcheck disable=SC1091
	source "$ROOT/release.env"
fi
STAGE="${STAGE:-ipa}"
TEAM_ID="${TEAM_ID:-2VA9TC6SG4}"
BUNDLE_ID="${BUNDLE_ID:-tech.zhongbei.screwout}"
APP_NAME="${APP_NAME:-screwout}"
DISPLAY_NAME="${DISPLAY_NAME:-Screw Out: Sweet Jam}"
SIGNING_IDENTITY="${SIGNING_IDENTITY:-Apple Distribution: Zhenwei Ruan (2VA9TC6SG4)}"
ASC_KEY_PATH="${ASC_KEY_PATH:-}"
ASC_KEY_ID="${ASC_KEY_ID:-}"
ASC_ISSUER="${ASC_ISSUER:-}"
# Debug builds always use Google's official test App ID. Release builds use
# the production app ID unless an explicit override is supplied.
if [[ "$STAGE" == "debug" ]]; then
	ADMOB_APP_ID="ca-app-pub-3940256099942544~1458002511"
else
	ADMOB_APP_ID="${ADMOB_APP_ID:-__NE_IOS_APP__}"
fi
PRIVACY="$ROOT/tools/ios/PrivacyInfo.xcprivacy"
DEFAULT_ICON="$ROOT/settings/app_icon_1024.png"
ICON_SRC="${ICON_SRC:-$DEFAULT_ICON}"
# Cocos 3.8.6 defaults to iOS 12.0; modern Xcode (26+) refuses anything
# below 15.0.
IOS_DEPLOYMENT_TARGET="${IOS_DEPLOYMENT_TARGET:-15.0}"
# New clang (Xcode 26+) hard-errors on patterns Cocos 3.8.6's vendored
# headers still use. Downgrade those diagnostics; real breakage still fails.
IOS_EXTRA_CXXFLAGS='$(inherited) -Wno-error=invalid-specialization -Wno-error=enum-constexpr-conversion -Wno-error=deprecated-declarations -Wno-error=deprecated-non-prototype'
# GoogleMobileAds is Swift-built but statically linked into an ObjC-only app:
# the linker needs the Swift static compatibility libs explicitly on the path.
# GoogleMobileAds is Swift-built but statically linked into an ObjC-only app:
# the linker needs the Swift static compatibility libs. Their directory moved
# across Xcode versions (usr/lib/swift/<platform> in 27, elsewhere in 26), so
# locate the archive on the actual toolchain instead of hardcoding a path.
SWIFT_COMPAT_DIR="$(dirname "$(find "$(xcode-select -p)/Toolchains/XcodeDefault.xctoolchain/usr/lib/swift" \
	-path '*iphoneos/libswiftCompatibility51.a' -print -quit 2>/dev/null)" 2>/dev/null || true)"
if [[ -z "$SWIFT_COMPAT_DIR" || ! -d "$SWIFT_COMPAT_DIR" ]]; then
	SWIFT_COMPAT_DIR="$(dirname "$(find "$(xcode-select -p)" \
		-name 'libswiftCompatibility51.a' -print -quit 2>/dev/null)" 2>/dev/null || true)"
fi
# Xcode 26 keeps the Swift static libs in a cryptex mount, outside the app.
if [[ -z "$SWIFT_COMPAT_DIR" || ! -f "$SWIFT_COMPAT_DIR/libswiftCompatibility51.a" ]]; then
	SWIFT_COMPAT_DIR="$(dirname "$(find /var/run/com.apple.security.cryptexd \
		-name 'libswiftCompatibility51.a' -print -quit 2>/dev/null)" 2>/dev/null || true)"
fi
if [[ -n "$SWIFT_COMPAT_DIR" && -f "$SWIFT_COMPAT_DIR/libswiftCompatibility51.a" ]]; then
	echo "swift compat libs: $SWIFT_COMPAT_DIR"
	IOS_EXTRA_LDFLAGS="\$(inherited) -L$SWIFT_COMPAT_DIR -lswiftCompatibility51 -lswiftCompatibility56 -lswiftCompatibilityConcurrency"
else
	echo "::warning::Swift static compatibility libs not found; relying on toolchain autolink"
	IOS_EXTRA_LDFLAGS='$(inherited)'
fi

eval "$(python3 "$ROOT/tools/set_versions.py" get)"
VERSION="${VERSION:-$version}"
BUILD="${BUILD:-$build}"
BUILD_DIR="$ROOT/build/ios"
PROJ_DIR="$BUILD_DIR/proj"
ARCHIVE="$ROOT/export/ios/$APP_NAME.xcarchive"
EXPORT_DIR="$ROOT/export/ios/export"
TEMPLATE_IOS="$ROOT/native/engine/ios"
BRIDGE_SRC="$ROOT/native/ios/admob"

find_cocos() {
	for candidate in \
		"${COCOS:-}" \
		"/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/MacOS/CocosCreator" \
		"$HOME/cocos-creator/CocosCreator.app/Contents/MacOS/CocosCreator"; do
		[[ -n "$candidate" && -x "$candidate" ]] && { echo "$candidate"; return; }
	done
}

cocos_build() {
	echo "== Cocos CLI build -> Xcode project"
	set +e
	"$CC_BIN" --project "$ROOT" --build "configPath=$ROOT/.tmp/build-config-ios.json"
	rc=$?
	set -e
	if [[ $rc != 36 && $rc != 0 ]]; then
		echo "Cocos CLI build failed with exit code $rc (36=ok, 32=bad params, 34=build error)" >&2
		exit 1
	fi
}

CC_BIN="$(find_cocos || true)"
if [[ -z "$CC_BIN" ]]; then
	echo "Cocos Creator 3.8.x not found. Set COCOS=/path/to/CocosCreator binary." >&2
	exit 1
fi

# Cocos 3.8.6 engine headers predate clang 17+; patch the installed editor's
# copy in place. Idempotent.
patch_engine_headers() {
	local header
	header="$(dirname "$(dirname "$CC_BIN")")/Resources/resources/3d/engine/native/cocos/core/event/EventTarget.h"
	if [[ -f "$header" ]] && grep -q -- '->template addEventListener(' "$header"; then
		sed -i.bak 's/->template addEventListener(/->addEventListener(/g' "$header" \
			&& rm -f "$header.bak"
		echo "patched engine header for new clang: $header"
	fi
}
patch_engine_headers

# Some vendored .a libraries have 64-bit mach-o members that are not 8-byte
# aligned; the new linker drops those members outright. Repack in place.
EDITOR_RES="$(dirname "$(dirname "$CC_BIN")")/Resources/resources/3d/engine/native/external"
LIB_DIRS=()
for d in ios/libs ios-m1-simulator/libs mac/libs; do
	[[ -d "$EDITOR_RES/$d" ]] && LIB_DIRS+=("$EDITOR_RES/$d")
done
if [[ ${#LIB_DIRS[@]} -gt 0 ]]; then
	python3 "$ROOT/tools/repack_libs.py" "${LIB_DIRS[@]}"
fi

if [[ "$STAGE" == "ipa" && ! -f "$ASC_KEY_PATH" ]]; then
	echo "App Store Connect key not found at: $ASC_KEY_PATH" >&2
	exit 1
fi

mkdir -p "$ROOT/.tmp" "$ROOT/export/ios"
RESOLVED="$ROOT/.tmp/build-config-ios.json"
python3 - "$ROOT/tools/build-config-ios.json" "$RESOLVED" <<'PY'
import json, os, sys
src, dst = sys.argv[1:]
with open(src) as f:
    cfg = json.load(f)
os.makedirs(os.path.dirname(dst), exist_ok=True)
with open(dst, 'w') as f:
    json.dump(cfg, f, indent=2, ensure_ascii=False)
PY

if [[ ! -d "$TEMPLATE_IOS" ]]; then
	echo "native/engine/ios missing — run the Cocos editor GUI once to materialise it" >&2
	exit 1
fi

# -- Bridge integration (persistent template edits, idempotent).
# The template CMakeLists lists sources explicitly (no glob), so the AdMob
# bridge must be appended before CMake configures the project.
CML="$TEMPLATE_IOS/CMakeLists.txt"
if ! grep -q "AdMobBridge.mm" "$CML"; then
	python3 - "$CML" <<'PY'
import sys
p = sys.argv[1]
src = open(p).read()
anchor = 'include(${CC_PROJECT_DIR}/../common/CMakeLists.txt)'
add = (anchor + "\n\n# AdMob bridge (added by tools/build_ios.sh)\n"
       "list(APPEND CC_PROJ_SOURCES\n"
       "    ${CC_PROJECT_DIR}/AdMobBridge.mm\n)\n"
       "set_source_files_properties(${CC_PROJECT_DIR}/AdMobBridge.mm PROPERTIES COMPILE_FLAGS \"-fobjc-arc\")\n")
open(p, 'w').write(src.replace(anchor, add, 1))
PY
	echo "CMakeLists: AdMob bridge source appended"
elif ! grep -q "fobjc-arc" "$CML"; then
	python3 - "$CML" <<'PY'
import sys
p = sys.argv[1]
src = open(p).read()
anchor = "${CC_PROJECT_DIR}/AdMobBridge.mm\n)"
add = anchor + "\nset_source_files_properties(${CC_PROJECT_DIR}/AdMobBridge.mm PROPERTIES COMPILE_FLAGS \"-fobjc-arc\")"
if anchor in src:
    open(p, 'w').write(src.replace(anchor, add, 1))
PY
	echo "CMakeLists: enabled -fobjc-arc on AdMobBridge.mm"
fi
if ! grep -q "AppTrackingTransparency" "$CML"; then
	python3 - "$CML" <<'PY'
import sys
p = sys.argv[1]
src = open(p).read()
anchor = 'cc_ios_after_target(${EXECUTABLE_NAME})'
add = (anchor + "\n\nif(IOS)\n"
       "    target_link_libraries(${EXECUTABLE_NAME} \"-framework AppTrackingTransparency\")\nendif()\n")
open(p, 'w').write(src.replace(anchor, add, 1))
PY
	echo "CMakeLists: ATT framework linked"
fi
# Always refresh the bridge sources from native/ios so template drift cannot
# ship a stale bridge (the JellyCube 2.0.0 lesson).
cp "$BRIDGE_SRC/AdMobBridge.mm" "$BRIDGE_SRC/AdMobBridge.h" "$TEMPLATE_IOS/"

cocos_build
python3 "$ROOT/tools/apply_brand_splash_ci.py" "$ROOT"

# Shared plist helpers.
plist_set() {
	local plist="$1" key="$2" value="$3"
	/usr/libexec/PlistBuddy -c "Set :$key $value" "$plist" 2>/dev/null \
		|| /usr/libexec/PlistBuddy -c "Add :$key string $value" "$plist"
}
apply_portrait_fullscreen() {
	local plist="$1"
	/usr/libexec/PlistBuddy -c "Delete :UISupportedInterfaceOrientations" "$plist" 2>/dev/null || true
	/usr/libexec/PlistBuddy -c "Add :UISupportedInterfaceOrientations array" \
		-c "Add :UISupportedInterfaceOrientations:0 string UIInterfaceOrientationPortrait" "$plist"
	/usr/libexec/PlistBuddy -c "Set :UIRequiresFullScreen true" "$plist" 2>/dev/null \
		|| /usr/libexec/PlistBuddy -c "Add :UIRequiresFullScreen bool true" "$plist"
}
inject_test_device_ids() {
	local plist="$1"
	[[ -f "$plist" ]] || return 0
	/usr/libexec/PlistBuddy -c "Delete :AdMobTestDeviceIdentifiers" "$plist" 2>/dev/null || true
	if [[ -z "${ADMOB_TEST_DEVICE_IDS:-}" ]]; then
		return 0
	fi
	python3 - "$plist" "$ADMOB_TEST_DEVICE_IDS" <<'PY'
import json, plistlib, sys

plist_path, raw = sys.argv[1], sys.argv[2].strip()
if not raw:
    sys.exit(0)

candidates = []
if raw.startswith("["):
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            candidates = [str(x) for x in parsed]
    except Exception:
        candidates = raw.split(",")
else:
    candidates = raw.split(",")

seen = set()
ids = []
for item in candidates:
    val = item.strip()
    if val and val not in seen:
        seen.add(val)
        ids.append(val)

if not ids:
    sys.exit(0)

with open(plist_path, "rb") as f:
    data = plistlib.load(f)
data["AdMobTestDeviceIdentifiers"] = ids
with open(plist_path, "wb") as f:
    plistlib.dump(data, f, fmt=plistlib.FMT_XML)
print(f"Injected {len(ids)} AdMobTestDeviceIdentifiers into {plist_path}")
PY
}

if [[ -f "$TEMPLATE_IOS/Info.plist" ]]; then
	echo "== patch template Info.plist (AdMob, portrait)"
	plist_set "$TEMPLATE_IOS/Info.plist" GADApplicationIdentifier "$ADMOB_APP_ID"
	apply_portrait_fullscreen "$TEMPLATE_IOS/Info.plist"
	/usr/libexec/PlistBuddy -c "Delete :AdMobTestDeviceIdentifiers" "$TEMPLATE_IOS/Info.plist" 2>/dev/null || true
	/usr/libexec/PlistBuddy -c "Delete :UIRequiredDeviceCapabilities:accelerometer" "$TEMPLATE_IOS/Info.plist" 2>/dev/null || true
	/usr/libexec/PlistBuddy -c "Delete :UIRequiredDeviceCapabilities:opengles-1" "$TEMPLATE_IOS/Info.plist" 2>/dev/null || true
	/usr/libexec/PlistBuddy -c "Set :UIRequiredDeviceCapabilities:arm64 true" "$TEMPLATE_IOS/Info.plist" 2>/dev/null \
		|| /usr/libexec/PlistBuddy -c "Add :UIRequiredDeviceCapabilities:arm64 bool true" "$TEMPLATE_IOS/Info.plist" 2>/dev/null || true
fi

if [[ ! -d "$PROJ_DIR" ]]; then
	echo "No Xcode proj at $PROJ_DIR" >&2
	exit 1
fi
XCODEPROJ="$(find -L "$PROJ_DIR" -maxdepth 2 -name '*.xcodeproj' -not -path '*CMakeFiles*' -type d -print -quit)"
if [[ -z "$XCODEPROJ" ]]; then
	echo "No app .xcodeproj under $PROJ_DIR" >&2
	exit 1
fi
echo "project: $XCODEPROJ"
SCHEME="$(xcodebuild -list -json -project "$XCODEPROJ" \
	| python3 -c 'import json,sys; print(json.load(sys.stdin)["project"]["schemes"][0])')"
echo "scheme: $SCHEME"

if [[ "$STAGE" == "xcode" ]]; then
	echo
	echo "STAGE=xcode: Xcode project ready at $PROJ_DIR (no compile attempted)."
	exit 0
fi

echo "== CocoaPods: GoogleMobileAds"
if [[ ! -f "$PROJ_DIR/Podfile" ]]; then
	cat > "$PROJ_DIR/Podfile" <<PODFILE
platform :ios, '$IOS_DEPLOYMENT_TARGET'
target '$SCHEME' do
  use_frameworks! :linkage => :static
  pod 'Google-Mobile-Ads-SDK', '13.13.0'
  pod 'GoogleUserMessagingPlatform', '3.1.0'
end

# Xcode 26 sandboxed script phases reject CocoaPods' resource-bundle copy
# steps ("Did you forget to declare this file as an output"); turn sandboxing
# off for every pod target.
post_install do |installer|
  installer.pods_project.targets.each do |t|
    t.build_configurations.each do |bc|
      bc.build_settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
    end
  end
end
PODFILE
fi
# CocoaPods <1.16 mis-generates UMP's resource-bundle phase on Xcode 26
# ("Build input file cannot be found: UserMessagingPlatformResources"); the
# brew build is 1.16+. Only switch when the preinstalled pod is too old.
if [[ "$(pod --version 2>/dev/null | head -1 | cut -d. -f1)" -lt 1 \
		|| "$(pod --version 2>/dev/null | head -1 | cut -d. -f2)" -lt 16 ]] 2>/dev/null; then
	HOMEBREW_NO_AUTO_UPDATE=1 brew install cocoapods >/dev/null 2>&1 || true
	hash -r
fi
echo "pod version: $(pod --version)"
python3 "$ROOT/tools/telemetry/prepare.py" ios "$PROJ_DIR"
if ! ruby -rxcodeproj -e '' 2>/dev/null; then
    export GEM_PATH="$(brew --prefix cocoapods)/libexec:$(gem env gempath)"
fi
ruby "$ROOT/tools/telemetry/integrate.rb" "$PROJ_DIR"
(cd "$PROJ_DIR" && pod install --repo-update)
WORKSPACE="$(find -L "$PROJ_DIR" -maxdepth 1 -name '*.xcworkspace' -print -quit)"
if [[ -z "$WORKSPACE" ]]; then
	echo "pod install produced no .xcworkspace" >&2
	exit 1
fi

if [[ "$STAGE" == "sim" ]]; then
	# Unsigned DEVICE build, not simulator: the engine's vendored libwebp.a
	# x86_64 slice lacks VP8 threading symbols and the CMake-generated sim
	# target ignores an ARCHS override; arm64 device compiles everything and
	# exercises the same link (Pods + Swift compat libs) the archive does.
	echo "== unsigned device compile (CI dry run)"
	xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release \
		-sdk iphoneos -destination 'generic/platform=iOS' ARCHS=arm64 \
		IPHONEOS_DEPLOYMENT_TARGET="$IOS_DEPLOYMENT_TARGET" \
		OTHER_CPLUSPLUSFLAGS="$IOS_EXTRA_CXXFLAGS" \
		OTHER_LDFLAGS="$IOS_EXTRA_LDFLAGS" \
		CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
		PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" build
	if [[ -n "${ADMOB_TEST_DEVICE_IDS:-}" ]]; then
		while IFS= read -r built_plist; do
			inject_test_device_ids "$built_plist"
		done < <(find "$PROJ_DIR" \( -path '*.app/Info.plist' -o -path '*CMakeFiles*Info.plist' \) -type f 2>/dev/null || true)
	fi
	echo
	echo "STAGE=sim: compile OK (no signing attempted)."
	exit 0
fi


echo "== archive (automatic signing + ASC API key)"
SIGNING_ARGS=(
	DEVELOPMENT_TEAM="$TEAM_ID"
	PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID"
	MARKETING_VERSION="$VERSION"
	CURRENT_PROJECT_VERSION="$BUILD"
	IPHONEOS_DEPLOYMENT_TARGET="$IOS_DEPLOYMENT_TARGET"
	OTHER_CPLUSPLUSFLAGS="$IOS_EXTRA_CXXFLAGS"
	OTHER_LDFLAGS="$IOS_EXTRA_LDFLAGS"
	GCC_GENERATE_DEBUGGING_SYMBOLS=YES
	-allowProvisioningUpdates
	-authenticationKeyPath "$ASC_KEY_PATH"
	-authenticationKeyID "$ASC_KEY_ID"
	-authenticationKeyIssuerID "$ASC_ISSUER"
	CODE_SIGN_STYLE=Automatic
	CODE_SIGN_IDENTITY="Apple Development"
)
rm -rf "$ARCHIVE"
xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" \
	-configuration Release -sdk iphoneos -destination 'generic/platform=iOS' \
	-archivePath "$ARCHIVE" \
	"${SIGNING_ARGS[@]}" \
	archive

echo "== patch the archived Info.plist"
APP_DIR="$(find "$ARCHIVE/Products" -maxdepth 3 -name '*.app' -type d -print -quit)"
if [[ -z "$APP_DIR" ]]; then
	echo "No .app inside $ARCHIVE/Products" >&2
	exit 1
fi
INFO_PLIST="$APP_DIR/Info.plist"
pb_set() {
	/usr/libexec/PlistBuddy -c "Set :$1 $2" "$INFO_PLIST" 2>/dev/null \
		|| /usr/libexec/PlistBuddy -c "Add :$1 string $2" "$INFO_PLIST"
}
pb_set ITSAppUsesNonExemptEncryption false
pb_set CFBundleDisplayName "$DISPLAY_NAME"
pb_set CFBundleShortVersionString "$VERSION"
pb_set CFBundleVersion "$BUILD"
pb_set GADApplicationIdentifier "$ADMOB_APP_ID"
# Enforce the same privacy defaults after Cocos generates the target plist.
/usr/libexec/PlistBuddy -c "Delete :NSUserTrackingUsageDescription" "$INFO_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :GADDelayAppMeasurementInit" "$INFO_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :GADDelayAppMeasurementInit bool true" "$INFO_PLIST"
apply_portrait_fullscreen "$INFO_PLIST"
inject_test_device_ids "$INFO_PLIST"
echo "Info.plist: $INFO_PLIST"

echo "== export App Store IPA"
cat > "$ROOT/export/ios/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key><string>app-store-connect</string>
	<key>signingStyle</key><string>automatic</string>
	<key>teamID</key><string>$TEAM_ID</string>
	<key>destination</key><string>export</string>
	<key>uploadSymbols</key><true/>
	<key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
rm -rf "$EXPORT_DIR"
# Keep the system rsync first: Homebrew rsync rejects -E and export dies
# with "Copy failed" (JellyCube lesson).
PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH" \
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$EXPORT_DIR" \
	-exportOptionsPlist "$ROOT/export/ios/ExportOptions.plist" \
	-allowProvisioningUpdates \
	-authenticationKeyPath "$ASC_KEY_PATH" \
	-authenticationKeyID "$ASC_KEY_ID" \
	-authenticationKeyIssuerID "$ASC_ISSUER"

IPA="$(find "$EXPORT_DIR" -name '*.ipa' -print -quit)"
if [[ -z "$IPA" ]]; then
	echo "Export produced no IPA" >&2
	exit 1
fi

echo "== inject PrivacyInfo.xcprivacy, App Store icons; re-sign"
STAGE_DIR="$ROOT/export/ios/ipa-stage"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
unzip -q "$IPA" -d "$STAGE_DIR"
APP_BUNDLE="$(find "$STAGE_DIR" -maxdepth 2 -name '*.app' -type d -print -quit)"
cp "$PRIVACY" "$APP_BUNDLE/PrivacyInfo.xcprivacy"
# This app saves progress locally. Google SDKs declare their own collection.
# Check the final bundle before signing, including the SDK manifests.
python3 "$ROOT/tools/ios/verify_privacy.py" "$APP_BUNDLE"

# Cocos writes accelerometer/opengles-1 into UIRequiredDeviceCapabilities;
# Apple's upload validation rejects accelerometer for visionOS compat.
/usr/libexec/PlistBuddy -c "Delete :UIRequiredDeviceCapabilities:accelerometer" "$APP_BUNDLE/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :UIRequiredDeviceCapabilities:opengles-1" "$APP_BUNDLE/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :UIRequiredDeviceCapabilities:arm64 true" "$APP_BUNDLE/Info.plist" 2>/dev/null || true

# App Store validation rejects uploads missing iPad icons; rebuild
# Assets.car from the single-size 1024 appiconset via actool.
ICONSET="$ROOT/.tmp/appicon"
rm -rf "$ICONSET" "$ROOT/.tmp/appicon-out"
mkdir -p "$ICONSET/AppIcon.appiconset" "$ROOT/.tmp/appicon-out"
python3 -m pip install --quiet --break-system-packages Pillow \
		|| python3 -m pip install --quiet Pillow || true
python3 - "$ICON_SRC" "$ICONSET/AppIcon.appiconset" <<'PY'
import json, os, sys
from PIL import Image
src_path, out_dir = sys.argv[1:]
src = Image.open(src_path).convert('RGBA')
bg = Image.new('RGB', src.size, (255, 255, 255))
bg.paste(src, mask=src.split()[3] if src.mode == 'RGBA' else None)

specs = [
    ("iphone", "60x60", "2x", 120, "icon_120.png"),
    ("iphone", "60x60", "3x", 180, "icon_180.png"),
    ("ipad", "76x76", "1x", 76, "icon_76.png"),
    ("ipad", "76x76", "2x", 152, "icon_152.png"),
    ("ipad", "83.5x83.5", "2x", 167, "icon_167.png"),
    ("ios-marketing", "1024x1024", "1x", 1024, "icon_1024.png"),
]
images = []
for idiom, size_str, scale, px, fname in specs:
    bg.resize((px, px), Image.Resampling.LANCZOS).save(os.path.join(out_dir, fname), 'PNG')
    images.append({
        "filename": fname,
        "idiom": idiom,
        "scale": scale,
        "size": size_str,
    })

with open(os.path.join(out_dir, "Contents.json"), "w", encoding="utf-8") as f:
    json.dump({"images": images, "info": {"author": "xcode", "version": 1}}, f, indent=2)
PY
cat > "$ICONSET/Contents.json" <<'JSON'
{ "info" : { "author" : "xcode", "version" : 1 } }
JSON
xcrun actool --compile "$ROOT/.tmp/appicon-out" --app-icon AppIcon \
	--output-partial-info-plist "$ROOT/.tmp/appicon-out/partial.plist" \
	--platform iphoneos --minimum-deployment-target "$IOS_DEPLOYMENT_TARGET" \
	"$ICONSET"
cp "$ROOT/.tmp/appicon-out/Assets.car" "$APP_BUNDLE/Assets.car"
cp "$ROOT/.tmp/appicon-out/"AppIcon*.png "$APP_BUNDLE/" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :CFBundleIcons" "$APP_BUNDLE/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :CFBundleIcons~ipad" "$APP_BUNDLE/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleIcons dict" \
	-c "Add :CFBundleIcons:CFBundlePrimaryIcon dict" \
	-c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array" \
	-c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60" \
	-c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName string AppIcon" \
	-c "Add :CFBundleIcons~ipad dict" \
	-c "Add :CFBundleIcons~ipad:CFBundlePrimaryIcon dict" \
	-c "Add :CFBundleIcons~ipad:CFBundlePrimaryIcon:CFBundleIconFiles array" \
	-c "Add :CFBundleIcons~ipad:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60" \
	-c "Add :CFBundleIcons~ipad:CFBundlePrimaryIcon:CFBundleIconFiles:1 string AppIcon76x76" \
	-c "Add :CFBundleIcons~ipad:CFBundlePrimaryIcon:CFBundleIconName string AppIcon" \
	"$APP_BUNDLE/Info.plist"

codesign --force --sign "$SIGNING_IDENTITY" \
	--preserve-metadata=entitlements,requirements,flags "$APP_BUNDLE"
codesign --verify --strict "$APP_BUNDLE"
FINAL_IPA="$ROOT/export/ios/$APP_NAME-$VERSION.ipa"
# Start clean: zip would otherwise keep entries that are no longer staged
# (stale JS/scene files survive and break the bundle seal).
rm -f "$FINAL_IPA"
(cd "$STAGE_DIR" && zip -qry "$FINAL_IPA" .)
echo "IPA: $FINAL_IPA (version $VERSION build $BUILD)"
