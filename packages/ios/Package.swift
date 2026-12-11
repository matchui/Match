// swift-tools-version: 6.0

import PackageDescription

// The Match UIKit renderer (no SwiftUI) and its SwiftUI bridge, built directly from the Match
// submodule. Bazel builds the same two modules from BUILD.bazel beside this file.
let package = Package(
    name: "MatchUIKit",
    platforms: [.iOS(.v18)],
    products: [
        .library(name: "MatchUIKit", targets: ["MatchUIKit"]),
        .library(name: "MatchUIKitSwiftUI", targets: ["MatchUIKitSwiftUI"]),
    ],
    targets: [
        .target(
            name: "MatchCore",
            path: "MatchUI",
            exclude: [
                "MatchAppHost.swift",
                "MatchRenderer.swift",
                "MatchVector.swift",
                "icon-map.json",
            ],
            sources: [
                "MatchBundleStore.swift",
                "MatchIconMap.swift",
                "MatchPatchStore.swift",
                "MatchRuntime.swift",
                "MatchWire.swift",
            ],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .target(
            name: "MatchUIKit",
            dependencies: ["MatchCore"],
            path: "MatchUIKit",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .target(
            name: "MatchUIKitSwiftUI",
            dependencies: ["MatchUIKit"],
            path: "MatchUIKitSwiftUI",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
