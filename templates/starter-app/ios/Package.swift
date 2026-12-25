// swift-tools-version:5.9
// The logic of the app as a Swift Package: it builds and tests on any Mac WITHOUT the simulator (`swift test`), which is what the CI job runs first.
// The SwiftUI files in App/ belong to the Xcode app target (README step 2) and import this package.
import PackageDescription

let package = Package(
    name: "StarterCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "StarterCore", targets: ["StarterCore"])],
    targets: [
        .target(name: "StarterCore"),
        .testTarget(name: "StarterCoreTests", dependencies: ["StarterCore"]),
    ]
)
