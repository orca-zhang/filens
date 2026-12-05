// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "FilensPreviewBinary",
    platforms: [.iOS(.v15)],
    products: [.library(name: "FilensPreview", targets: ["FilensPreview"])],
    targets: [
        .binaryTarget(name: "FilensPreview",
            url: "https://raw.githubusercontent.com/orca-zhang/filens/b281539c3bfb80c39df28a18531647fef19bf6bd/artifacts/filens-ios-xcframework-0.1.9.zip",
            checksum: "09e5cbfc35f7fe370718671179a1cd864c79f34f930f46da66f51d35f9de2dde")
    ]
)
