# FiLens 0.1.9 binary integration

This branch validates HTTPS distribution of the FiLens mobile SDKs against the
offline runtime in the published v0.6.8 source SDKs. Its immutable artifact
revision is `b281539c3bfb80c39df28a18531647fef19bf6bd`.

The repository root is a Swift package exporting `FilensPreview`. It references
the XCFramework ZIP at the artifact revision and checks the archive checksum.
The Android coordinate is `app.filens:filens-preview:0.1.9` in the
[Maven repository at the artifact revision](https://raw.githubusercontent.com/orca-zhang/filens/b281539c3bfb80c39df28a18531647fef19bf6bd/maven).
The Android repository includes Gradle metadata, the POM and dependency information.

[SDK integration guide](https://github.com/orca-zhang/filens/blob/main/sdk/README.md)
