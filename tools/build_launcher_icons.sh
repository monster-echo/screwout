#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source_icon=store_assets/flow_brand/icons/PlayIcon_512x512.png
listed=store_assets/listing_package_v2/google_play/PlayIcon_512x512.png
if [[ -f "$listed" ]]; then
  source_icon="$listed"
  cp "$listed" site/public/icon.png
elif [[ ! -f "$source_icon" ]]; then
  source_icon=site/public/icon.png
  echo "3cd60292ede417cd5e8d394b0797bee0753701b0a6930af3ca96e7b53104acec  $source_icon" | shasum -a 256 -c -
fi
java -Djava.awt.headless=true tools/AndroidIcons.java "$source_icon"
if [[ -d store_assets/flow_brand/icons ]]; then
  cp native/android/res/mipmap-xxxhdpi/ic_launcher_foreground.png store_assets/flow_brand/icons/AdaptiveIcon_fg_432.png
fi
