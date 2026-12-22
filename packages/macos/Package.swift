// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MatchAppKit",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "MatchAppKit", targets: ["MatchAppKit"]),
        .library(name: "MatchAppKitSwiftUI", targets: ["MatchAppKitSwiftUI"]),
        .executable(name: "MatchGlassGallery", targets: ["MatchGlassGallery"])
    ],
    targets: [
        .target(name: "MatchAppKit", path: ".", exclude: ["README.md", "Tests", "MatchAppKitSwiftUI", "Gallery"], sources: ["MatchAppKit", "Shared"]),
        .target(name: "MatchAppKitSwiftUI", dependencies: ["MatchAppKit"], path: "MatchAppKitSwiftUI"),
        .executableTarget(name: "MatchGlassGallery", dependencies: ["MatchAppKit"], path: "Gallery", exclude: ["build.sh", ".gitignore", "MatchGlassGallery.app"]),
        .testTarget(name: "MatchAppKitTests", dependencies: ["MatchAppKit", "MatchAppKitSwiftUI"], path: "Tests")
    ],
    swiftLanguageModes: [.v5]
)
