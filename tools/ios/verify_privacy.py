"""Check app and bundled ad SDK privacy manifests before distribution."""
import plistlib
import sys
from pathlib import Path

def validate(folder):
    paths = list(folder.rglob("PrivacyInfo.xcprivacy"))
    required = {"GoogleMobileAdsResources.bundle", "UserMessagingPlatformResources.bundle"}
    if folder / "PrivacyInfo.xcprivacy" not in paths or not required.issubset({f.parent.name for f in paths}):
        raise ValueError("Missing application or Google SDK privacy manifest")
    for file in paths:
        manifest = plistlib.loads(file.read_bytes())
        domains = manifest.get("NSPrivacyTrackingDomains", [])
        tracking = manifest.get("NSPrivacyTracking", False)
        if not isinstance(tracking, bool) or not isinstance(domains, list) or tracking != bool(domains):
            raise ValueError(f"Tracking and domains disagree in {file}")
        if any(not isinstance(d, str) or not d.strip() or "/" in d for d in domains):
            raise ValueError(f"Invalid tracking domain in {file}")
        print("Verified privacy manifest:", file.relative_to(folder))

if __name__ == "__main__":
    validate(Path(sys.argv[1]))
