# ClockBlock fabrication exports

KiCad-generated ClockBlock front copper and drill samples from
`@tracespace/fixtures@4.2.7`, under `boards/clockblock/`. The original CC BY-SA
3.0 notice is retained in [LICENSE](LICENSE). [Upstream package](https://www.npmjs.com/package/@tracespace/fixtures/v/4.2.7)

| File | SHA-256 |
| --- | --- |
| clockblock-F_Cu.gbr | `05c4b840759aa87e3e5b7703827823baf46814a335c9fa562a8fd4998036ef47` |
| clockblock.drl | `363484cd0bed23dc033ffe83026191513d1a2e2fea5bfb87f0e818f5119e975f` |

## Fomu PVT1 KiCad board and Gerber profile

The native four-layer board and its published Gerber outline come from Sean
Cross and the Fomu Hardware contributors. They are redistributed under
[CC BY-SA 4.0](fomu-LICENSE). The board came from `archive/pvt/pcb` and the
profile from `archive/pvt/releases/pvt1/gerber` in the same upstream revision.
[Fomu Hardware at 9fdebede](https://github.com/im-tomu/fomu-hardware/tree/9fdebede731c1d963335d65d25c7663cb934f925/archive/pvt)

| Local file | Upstream file | SHA-256 |
| --- | --- | --- |
| fomu-pvt.kicad_pcb | tomu-fpga.kicad_pcb | `f97aef8a70d8010ecf31eba9403964db468cfa227286808359524630e426a322` |
| fomu-pvt-Edge_Cuts.gm1 | tomu-fpga-Edge.Cuts.gm1 | `72364400afbe273833d16863a531e0427c1668191289f693ec9413a38517fbf9` |

`layered.kicad_pcb` is a synthetic board for checking current syntax, layer
visibility, rotated footprints, slotted drills and holes in saved copper fills.
