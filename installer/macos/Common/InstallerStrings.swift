import Foundation

enum InstallerStrings {
    static func buildLauncherInfoPlist(safeShort: String, safeBundleVer: String, safeBundleId: String) -> String {
        return """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0">
        <dict>
          <key>CFBundleDevelopmentRegion</key>
          <string>en</string>
          <key>CFBundleDisplayName</key>
          <string>Antigravity Prism</string>
          <key>CFBundleExecutable</key>
          <string>launch</string>
          <key>CFBundleIconFile</key>
          <string>AppIcon</string>
          <key>CFBundleIdentifier</key>
          <string>\(safeBundleId)</string>
          <key>CFBundleInfoDictionaryVersion</key>
          <string>6.0</string>
          <key>CFBundleName</key>
          <string>Antigravity Prism</string>
          <key>CFBundlePackageType</key>
          <string>APPL</string>
          <key>CFBundleShortVersionString</key>
          <string>\(safeShort)</string>
          <key>CFBundleSignature</key>
          <string>????</string>
          <key>CFBundleVersion</key>
          <string>\(safeBundleVer)</string>
          <key>LSMinimumSystemVersion</key>
          <string>12.0</string>
          <key>LSUIElement</key>
          <false/>
          <key>NSHighResolutionCapable</key>
          <true/>
        </dict>
        </plist>
        """ + "\n"
    }

    static func bareRelaunchPromptTitle() -> String {
        return InstallerI18n.tr(
            "Kích hoạt AGY Prism Studio ngay",
            "Activate AGY Prism Studio Now"
        )
    }

    static func bareRelaunchPromptMessage() -> String {
        return InstallerI18n.tr(
            "Antigravity (v2.33.0+) đang chạy nhưng chưa có cờ cổng cầu nối CDP cục bộ (--remote-debugging-port=0).\n\nMở lại Antigravity ngay để kích hoạt giao diện AGY Prism Studio?",
            "Antigravity (v2.33.0+) is currently running without the local optical bridge flag (--remote-debugging-port=0).\n\nRelaunch Antigravity now to activate the AGY Prism Studio UI immediately?"
        )
    }
}
