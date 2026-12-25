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
        .library(name: "MatchStore", targets: ["MatchStore"]),
        .library(name: "MatchAudio", targets: ["MatchAudio"]),
        .library(name: "MatchCamera", targets: ["MatchCamera"]),
        .library(name: "MatchWidgetKit", targets: ["MatchWidgetKit"]),
    ],
    targets: [
        .testTarget(name: "MatchUIKitTests", dependencies: ["MatchUIKit", "MatchWidgetKit", "MatchAudio"], path: "Tests",
                    swiftSettings: [.swiftLanguageMode(.v5)]),
        // One module, as Bazel builds it (BUILD.bazel): the engine plus the wire model and JS
        // runtime from MatchUI, which the engine's own types (MatchVector…) complete.
        .target(
            name: "MatchUIKit",
            path: ".",
            exclude: ["Tests"],
            sources: [
                "MatchUIKit",
                "MatchUI/MatchBundleStore.swift",
                "MatchUI/MatchIconMap.swift",
                "MatchUI/MatchPatchStore.swift",
                "MatchUI/MatchRuntime.swift",
                "MatchUI/MatchWire.swift",
            ],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .target(
            name: "MatchUIKitSwiftUI",
            dependencies: ["MatchUIKit"],
            path: "MatchUIKitSwiftUI",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        // In-app purchases (StoreKit 2): only for an app that sells something.
        .target(
            name: "MatchStore",
            dependencies: ["MatchUIKit"],
            path: "MatchStore",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        // One audio player for the app: only for an app that plays audio (it needs the audio background mode).
        .target(
            name: "MatchAudio",
            dependencies: ["MatchUIKit"],
            path: "MatchAudio",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        // The live camera behind <Camera>: only for an app that shows one (it needs NSCameraUsageDescription).
        .target(
            name: "MatchCamera",
            path: "MatchCamera",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        // Extension-safe SwiftUI + WidgetKit renderer (zero UIApplication references).
        .target(
            name: "MatchWidgetKit",
            path: "MatchWidgetKit",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
