#!/bin/sh
# Builds BetterViewNotify.app — a tiny LSUIElement macOS helper that posts UNUserNotificationCenter alerts
# bearing Better View's own app icon (rendered from the geometric logo in assets/logo.svg) instead of Script Editor.
# Usage: scripts/build-notifier.sh <output-app-path> [version]
set -eu
APP="${1:?usage: build-notifier.sh <output.app> [version]}"
VER="${2:-0.7.0}"

[ "$(uname -s)" = "Darwin" ] || { echo "Skipping BetterViewNotify.app build on non-macOS" >&2; exit 0; }
command -v swiftc >/dev/null 2>&1 || { echo "swiftc not found; skipping BetterViewNotify.app (will fall back to osascript)" >&2; exit 0; }

TMP=$(mktemp -d "${TMPDIR:-/tmp}/bv-notify-XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# 1. Generate pixel-perfect AppIcon.icns directly via CoreGraphics (exact assets/logo.svg geometry, zero browser needed).
cat <<'SWIFT' > "$TMP/gen_icon.swift"
import AppKit
import CoreGraphics

let outDir = CommandLine.arguments[1]
let sizes: [(String, Int)] = [
  ("icon_16x16.png", 16), ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32), ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128), ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256), ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512), ("icon_512x512@2x.png", 1024),
]

func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
  CGColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a)
}

for (name, px) in sizes {
  let cs = CGColorSpace(name: CGColorSpace.sRGB)!
  guard let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                            space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { continue }
  // Flip to match SVG 64x64 top-left coordinate system with macOS squircle padding
  let s = CGFloat(px) / 64.0
  ctx.translateBy(x: 0, y: CGFloat(px))
  ctx.scaleBy(x: s, y: -s)
  ctx.setAllowsAntialiasing(true)
  ctx.setShouldAntialias(true)

  // Background rounded tile (#1f6feb -> vibrant aurora indigo-blue gradient)
  let bgRect = CGRect(x: 2, y: 2, width: 60, height: 60)
  let bgPath = CGPath(roundedRect: bgRect, cornerWidth: 14, cornerHeight: 14, transform: nil)
  ctx.saveGState()
  ctx.addPath(bgPath)
  ctx.clip()
  if let grad = CGGradient(colorsSpace: cs, colors: [color(31, 111, 235), color(79, 70, 229)] as CFArray, locations: [0, 1]) {
    ctx.drawLinearGradient(grad, start: CGPoint(x: 4, y: 4), end: CGPoint(x: 60, y: 60), options: [])
  }
  ctx.restoreGState()

  // Tree trunk & branches: M18 23v26 M18 34h14 M18 49h14
  ctx.setStrokeColor(color(255, 255, 255))
  ctx.setLineWidth(3.6)
  ctx.setLineCap(.round)
  ctx.beginPath()
  ctx.move(to: CGPoint(x: 18, y: 23)); ctx.addLine(to: CGPoint(x: 18, y: 49))
  ctx.move(to: CGPoint(x: 18, y: 34)); ctx.addLine(to: CGPoint(x: 32, y: 34))
  ctx.move(to: CGPoint(x: 18, y: 49)); ctx.addLine(to: CGPoint(x: 32, y: 49))
  ctx.strokePath()

  // Nodes: white root (18,18), emerald mid (37,34), amber leaf (37,49)
  func circle(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat, _ c: CGColor) {
    ctx.setFillColor(c)
    ctx.fillEllipse(in: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
  }
  circle(18, 18, 5, color(255, 255, 255))
  circle(37, 34, 5, color(63, 185, 80))
  circle(37, 49, 5, color(210, 153, 34))

  // Top translucent bar: rect x=26 y=14 w=26 h=8 rx=4
  ctx.setFillColor(color(255, 255, 255, 0.88))
  ctx.addPath(CGPath(roundedRect: CGRect(x: 26, y: 14, width: 26, height: 8), cornerWidth: 4, cornerHeight: 4, transform: nil))
  ctx.fillPath()

  if let img = ctx.makeImage() {
    let rep = NSBitmapImageRep(cgImage: img)
    if let png = rep.representation(using: .png, properties: [:]) {
      try? png.write(to: URL(fileURLWithPath: "\(outDir)/\(name)"))
    }
  }
}
SWIFT

ICONSET="$TMP/AppIcon.iconset"
mkdir -p "$ICONSET"
swiftc -O "$TMP/gen_icon.swift" -o "$TMP/gen_icon"
"$TMP/gen_icon" "$ICONSET"

# 2. Build the tiny LSUIElement UNUserNotificationCenter helper app bundle.
cat <<'SWIFT' > "$TMP/main.swift"
import AppKit
import UserNotifications

final class Delegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  var payload: (title: String, subtitle: String, body: String)?

  func applicationDidFinishLaunching(_ note: Notification) {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    let args = CommandLine.arguments
    if args.count >= 4 {
      payload = (args[1], args[2], args[3])
      send(center)
    } else {
      activateAntigravity()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { NSApp.terminate(nil) }
    }
  }

  func send(_ center: UNUserNotificationCenter) {
    center.requestAuthorization(options: [.alert, .sound]) { granted, err in
      guard granted, let p = self.payload else {
        fputs("notify-auth-failed: \(err?.localizedDescription ?? "denied")\n", stderr)
        exit(2)
      }
      let content = UNMutableNotificationContent()
      content.title = p.title
      content.subtitle = p.subtitle
      content.body = p.body
      content.sound = .default
      let req = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
      center.add(req) { addErr in
        if let addErr = addErr {
          fputs("notify-add-failed: \(addErr.localizedDescription)\n", stderr)
          exit(3)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { exit(0) }
      }
    }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    activateAntigravity()
    done()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { NSApp.terminate(nil) }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .sound])
  }

  func activateAntigravity() {
    for bid in ["com.google.antigravity", "com.google.GeminiMacOS"] {
      if let running = NSRunningApplication.runningApplications(withBundleIdentifier: bid).first {
        running.activate(options: [.activateAllWindows])
        return
      }
    }
    let url = URL(fileURLWithPath: "/Applications/Antigravity.app")
    if FileManager.default.fileExists(atPath: url.path) {
      NSWorkspace.shared.open(url)
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
app.delegate = delegate
app.run()
SWIFT

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O "$TMP/main.swift" -o "$APP/Contents/MacOS/BetterViewNotify"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat <<PLIST > "$APP/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>dev.betterview.notify</string>
  <key>CFBundleName</key><string>Better View</string>
  <key>CFBundleDisplayName</key><string>Better View</string>
  <key>CFBundleExecutable</key><string>BetterViewNotify</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VER}</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
  <key>NSUserNotificationAlertStyle</key><string>alert</string>
</dict>
</plist>
PLIST

codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
echo "Built $APP"
