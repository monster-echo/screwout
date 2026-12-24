#!/usr/bin/env bash
# Synchronize only managed files. No writes to external projects or stores.
set -euo pipefail
cd "$(dirname "$0")/.."
logo=assets/resources/sprites/backgrounds/logo_screw_out.png
icon=settings/app_icon_1024.png
package=store_assets/listing_package_v2
sync_file() {
  if ! cmp -s "$1" "$2"; then cp "$1" "$2"; fi
}
sync_file "$logo" settings/splash_logo.png
if [[ "${1:-}" != ios ]]; then bash tools/build_launcher_icons.sh; fi
if [[ "${1:-}" == android ]]; then exit 0; fi
if [[ -f "$package/apple/AppIcon_1024x1024.png" ]]; then
  sync_file "$package/apple/AppIcon_1024x1024.png" "$icon"
  if [[ "${1:-}" != ios ]]; then sync_file "$package/google_play/PlayIcon_512x512.png" site/public/icon.png; fi
elif [[ -f store_assets/flow_brand/icons/AppIcon_1024x1024.png ]]; then
  sync_file store_assets/flow_brand/icons/AppIcon_1024x1024.png "$icon"
elif [[ ! -f "$icon" ]]; then
  echo "Missing the 1024px app icon" >&2
  exit 1
fi
for folder in settings/launch native/ios; do
  for image in LaunchScreenBackground{,Portrait,Landscape}.png; do sync_file "$logo" "$folder/$image"; done
done
if [[ -d native/engine/ios ]]; then
  sync_file "$icon" native/engine/ios/AppIcon_1024x1024.png
  setdir=native/engine/ios/Images.xcassets/AppIcon.appiconset
  if [[ -d "$setdir" ]] && ! cmp -s "$icon" "$setdir/1024.png"; then
    for size in 29 40 57 58 60 80 87 114 120 180; do
      sips -z "$size" "$size" "$icon" --out "$setdir/$size.png" >/dev/null
    done
    sync_file "$icon" "$setdir/1024.png"
  fi
fi
