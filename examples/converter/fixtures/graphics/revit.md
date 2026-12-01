# Revit preview fixtures

`sample.rvt` is **Revit IFC5 Einhoven**, saved in Revit 2023. The MIT license is
reproduced in [revit-LICENSE](revit-LICENSE). SHA-256
`d3a0c6d37d3f47a1726bc5aa7fe3880ed3c13bbe819b5e64680f6710b15aa948`.
[Source file](https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets/fd755e18cec40ed016d06b082f420d796571fef1/Revit/Revit_IFC5_Einhoven.rvt)

The browser regression uses this sample by default. To test two additional
projects, put the files below in a directory and set `FILENS_REVIT_FIXTURES`
to that directory when running
`node scripts/test-ifc-preview.mjs cli/target/release/filens`.
The regression checks all three project hashes, rendered triangles, model bounds
in metres, and recovered component names.

| Local filename | Source project | SHA-256 |
| --- | --- | --- |
| `core-interior.rvt` | [Core Interior, Revit 2024](https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets/fd755e18cec40ed016d06b082f420d796571fef1/Revit/2024_Core_Interior.rvt) | `c805df445d613b408e37337765572021265e3f5dfdc7d1fa53b22ba1600b8014` |
| `re1.rvt` | [RE1 Architecture, Revit 2025](https://raw.githubusercontent.com/Drshelden/IFC-ECS/9e8b37175a0fba1397f7011aeee917fe52de7623/data/RE1/RE1-Architecture.rvt) | `4a78bdd68e7f4dd7806060db07c222da9a810e20b3f303c17a443294b91c8ce4` |

For RE1 Architecture, the mesh bounds of seven matching wall element IDs were
compared with the Revit-exported IFC2×3 file decoded by WebIFC. All seven wall
thicknesses and heights agreed within 1 mm. Three wall spans agreed within
1 mm, three differed by 15 mm, and one differed by 115 mm. SHA-256 of the IFC
reference is `a9b5d36677aa6a8bb91b77d8bc354ed9028a7ca3e9e2491a47ba14cfd8e26200`.
[Authoring reference](https://raw.githubusercontent.com/Drshelden/IFC-ECS/9e8b37175a0fba1397f7011aeee917fe52de7623/data/RE1/RE1-Architecture.ifc)
