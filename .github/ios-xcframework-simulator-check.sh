#!/usr/bin/env bash
set -euo pipefail
app="$RUNNER_TEMP/FiLensSdkCheck.app"
container="$RUNNER_TEMP/packed/FilensPreview.xcframework"
simulator="$container/ios-arm64_x86_64-simulator"
mkdir -p "$app/Frameworks"
cp -R "$simulator/FilensPreview.framework" "$app/Frameworks/"
cp apps/demo/public/samples/filens-cosmic-atlas.pdf "$app/preview.pdf"
cp apps/demo/public/samples/filens-observatory.xlsx "$app/preview.xlsx"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.filens.xcframework.check</string>
<key>CFBundleExecutable</key><string>FiLensSdkCheck</string>
<key>CFBundleName</key><string>FiLens SDK Check</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>MinimumOSVersion</key><string>15.0</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
cat > "$RUNNER_TEMP/Check.swift" <<'SWIFT'
import UIKit
import FilensPreview

@main
final class App: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let preview = FilensPreviewView(frame: .zero)
    private var active: String?
    private var results: [String] = []

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let controller = UIViewController()
        controller.view = preview
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        preview.onRendered = { [weak self] in
            guard let self, let active = self.active else { return }
            self.active = nil
            self.record("rendered " + active)
            if active == "pdf" { DispatchQueue.main.async { self.open("xlsx") } }
        }
        preview.onError = { [weak self] error in self?.record("error " + error.code + " " + error.message) }
        open("pdf")
        return true
    }
    private func open(_ kind: String) {
        active = kind
        preview.open(fileURL: Bundle.main.url(forResource: "preview", withExtension: kind)!)
    }
    private func record(_ result: String) {
        results.append(result)
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("result.txt")
        try! (results.joined(separator: "\n") + "\n").write(to: file, atomically: true, encoding: .utf8)
    }
}
SWIFT
target="$(uname -m)-apple-ios15.0-simulator"
sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
xcrun --sdk iphonesimulator swiftc -sdk "$sdk" -target "$target" -swift-version 5 -parse-as-library \
  -F "$simulator" -framework FilensPreview -Xlinker -rpath -Xlinker @executable_path/Frameworks \
  "$RUNNER_TEMP/Check.swift" -o "$app/FiLensSdkCheck"
codesign --force --sign - "$app/Frameworks/FilensPreview.framework"
codesign --force --sign - "$app"
device="$(xcrun simctl list devices available --json | python3 -c 'import json,sys; a=json.load(sys.stdin); print(next(d["udid"] for r, ds in sorted(a["devices"].items(), reverse=True) if ".iOS-" in r for d in ds if d["name"].startswith("iPhone")))')"
if ! xcrun simctl boot "$device"; then
  xcrun simctl list devices booted | grep -F "$device"
fi
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
xcrun simctl launch "$device" app.filens.xcframework.check
data="$(xcrun simctl get_app_container "$device" app.filens.xcframework.check data)"
result="$data/Documents/result.txt"
for attempt in $(seq 1 90); do
  if [ -f "$result" ] && grep -q '^error ' "$result"; then cat "$result"; exit 1; fi
  if [ -f "$result" ] && grep -Fxq 'rendered xlsx' "$result"; then
    grep -Fxq 'rendered pdf' "$result"
    cat "$result"
    exit 0
  fi
  sleep 1
done
if [ -f "$result" ]; then cat "$result"; fi
xcrun simctl spawn "$device" log show --last 3m --predicate 'process == "FiLensSdkCheck"' --style compact | tail -80
exit 1
