# Audit of adjustable interface dimensions

**Start with the Gridfinity thumbscrew.** A bin and a custom Weighted base can each pass validation while the screw collides with the base or falls short of the bin. Next, distinguish named hardware and catalogue sizes from custom dimensions. Keep the controls that compensate for measured stock or printer variation.

This is a report. The proposed limits below have no effect on current exports or saved parts.

## Method and scope

I checked fit-related controls in Gridfinity, openGrid, Painel perfurado, Móveis and Sofá against their parameter models, validators and builders. The examples use millimetres. I measured the exported geometry at commit `153b0a2` and checked the catalogue example by saving and reopening its parameters. Unless specified, change only the listed fields from their defaults. Start each example from a fresh part.

The probes measure collisions or missing contact in ideal geometry. They cannot establish retention force, print quality or material deformation. A set is a group of parts for printing. Its [object count](../src/tools/gridfinity/core/project/set.ts#L71) checks each entry independently. Only check pairs as an assembly when the user has identified them as mates.

## 1. Gridfinity thumbscrew and Weighted base · high priority

The [bin joint](../src/tools/gridfinity/core/bin.ts#L1443) assumes the **default** Weighted base. The [base checks](../src/tools/gridfinity/core/baseplate.ts#L428) test the opening against the local pocket. The bin panel explains the default assumption, but changing the base does not recalculate the screw.

Use a 1×1 Caixa with **Thumbscrew central** and a 1×1 Weighted Base with **Furo para thumbscrew**. Place the screw head against the pocket roof, centred on the cell. The default screw has a Ø20 × 4 mm head and 5.65 mm of thread. Measure engagement as pocket depth plus threaded length minus the [seated foot height](../src/tools/gridfinity/core/baseplate.ts#L302).

| Single base edit (mm) | Result with the same screw |
|---|---|
| Defaults | 3.25 mm engaged, head flush, less than 0.0001 mm³ overlap with the base |
| Lado do bolso from 21.4 to 18 | The head intersects the base by 46.85 mm³ |
| Prof. do bolso do peso from 4 to 3 | The head projects 1 mm below the base |
| Espessura do piso from 6.4 to 10 | The tip stops 0.35 mm short of the foot |
| Folga abaixo do perfil from 0.35 to 5 | The seat rises to 11.05 mm. The tip stops 1.40 mm short |

Each edit produced zero errors and zero advisory notes for both parts. Conjunto counted three objects and zero invalid entries. These cases concern the printbench fastener design. They do not change the Gridfinity pitch.

**Recommendation.** Offer a shared default joint when the thumbscrew is enabled. Derive head geometry and screw length from it. Keep custom weight pockets available for real weights. If the base differs from that joint, signal the mismatch in Base and offer an explicit reset. A custom pair needs the actual plate dimensions.

**Acceptance check.** Test 1×1 and 2×1 pairs, including the four edits above. Check head fit, bottom projection, a bearing ring at least 0.9 mm wide, at least one full turn of engagement (1.5 mm) and another 1.5 mm before the tip bottoms out. Use the existing [screw tests](../src/tools/gridfinity/core/thumbscrew.test.ts) as the control.

## 2. Magnet pockets · high priority for Ø6 × 2 hardware

### Round seats

The [nominal hole](../src/tools/gridfinity/core/spec.ts#L42) is 6.5 mm across. The [bin](../src/tools/gridfinity/ui/BinPanel.tsx#L1347), [Weighted base](../src/tools/gridfinity/ui/BaseplatePanel.tsx#L196) and [receiver lid](../src/tools/gridfinity/ui/LidPanel.tsx#L108) allow depths down to 0.5 mm. A shallow pocket can be intentional for a thinner magnet.

Seat a 1×1 bin on each 1×1 receiver. Enable round magnet holes on both parts. Place a Ø6 × 2 cylinder against the bottom of each opposing pocket at (13, 13). With 2.4 mm pockets the magnets clear each other. At 2 mm they touch. At 1.9 mm each projects 0.1 mm. The pair overlaps by 0.2 mm axially, about 5.65 mm³ at one site. Both pairs still pass validation.

**Recommendation.** Make the magnet size explicit. For Ø6 × 2, retain 2.4 mm as the default and require at least 2 mm for a flush round seat. Keep a separate custom thickness for other hardware. Test 1.9, 2 and 2.4 on both receivers. Keep lateral pockets and crush ribs separate because they intentionally use interference.

### Press-fit settings and labels

The [rib controls](../src/tools/gridfinity/ui/MagnetFields.tsx#L55) accept six ribs at Ø6.4 while the description still says eight at Ø5.9. Against a Ø6 magnet, the selected tips leave 0.2 mm of radial clearance. The [lateral pocket](../src/tools/gridfinity/ui/BinPanel.tsx#L1273) also accepts Ø6.4 × 2.1 mm with the default 0.4 mm floor while the description says Ø5.86 × 1.9 and describes a tight fit. In both 1×1 bins, a centred Ø6 × 2 mm cylinder had less than 0.000001 mm³ overlap with the plastic.

**Recommendation.** Display the active count and dimensions, identify clearance and interference by their sign, and reserve a press-fit label for a profile with actual interference. Test both examples and the default labels. Require a print test before tightening the allowed range for a material.

## 3. Furniture pull · medium priority

[Configurar parafuso](../src/tools/furniture/ui/ScrewDialog.tsx#L408) already warns when a bore reaches the outside diameter of the hardware. [Validation](../src/tools/furniture/core/params.ts#L126) still allows applying the edit if wall and depth checks pass.

Set the arm angle to 0°. With direct M4 mounting, change the pilot from 3.3 to 4.1 mm. A centred Ø4 cylinder extending 10 mm into the arm now clears the hole completely. With the M4 insert, change the socket from 5.7 to 6.5 mm. A Ø6.3 × 4 insert envelope likewise has zero overlap with the plastic. Both pulls build successfully.

**Recommendation.** For named hardware, keep deriving the initial bore from the [fastener table](../src/tools/furniture/core/fasteners.ts#L26). Refuse a pilot at or above the screw diameter or a socket at or above the insert body diameter for that preset. Preserve a deliberate custom hardware option for different inserts or processes. Test equality, both examples and switching mounting types without losing either setup.

## 4. Catalogue pockets · medium priority

[The pocket editor](../src/tools/gridfinity/ui/PocketPanel.tsx#L128) keeps the catalogue item as a reference after manual edits. Choose AAA (LR03) upright in a solid 1×1 bin without a lip. Change the item diameter from 10.5 to 8 mm and reopen the saved part. The stored item still says `battery-aaa`. With the default total clearance of 0.25 mm, the [cylindrical bore](../src/tools/gridfinity/core/pockets.ts#L144) is only 8.25 mm across. Validation reports no problem.

**Recommendation.** Show the nominal dimensions read-only while the preset is selected. Allow switching to **Medidas próprias** with the current values intact. For existing edited references, show the difference and offer a reset. Keep pocket depth, placement, finger access and clearance editable. Verify the sidebar, 3D editor, fills, undo and reopening agree.

## Controls worth keeping

| Area | Boundary to preserve | Evidence |
|---|---|---|
| Gridfinity feet and stacking | Keep the 42 mm pitch, 7 mm height unit, 0.5 mm total gap and the [foot profile](../src/tools/gridfinity/core/spec.ts) fixed. Econômico keeps a 4 mm band around a recess 4 mm deep on whole feet and 3 mm deep on half feet. Keep bounded lip finishing choices. | On a 1×1, 3-unit bin, flat lip truncations of 0.1, 0.6 and 1.9 mm all seated at 20.65 mm with overlap below 0.000001 mm³. All collided 0.05 mm lower. |
| Gridfinity drawers, clips and sliding lids | Keep running clearance and intentional detent interference. Derive mating profiles together. | [Drawer dimensions](../src/tools/gridfinity/core/drawers.ts#L165) include the calculated seat. [Clip geometry](../src/tools/gridfinity/core/clip.ts) separates flank clearance and spring interference. |
| Porta-carregadores | Keep pin profiles fixed and per-side clearance bounded to 0.25–0.60 mm. | [Grid limits](../src/tools/gridfinity/chargers/core/grid.ts#L8) and largest-plug fit tests. |
| openGrid | Keep the 28 mm pitch and nub tips fixed. Retain snap clearance and peg adjustment. | On two adjacent 2×1 test boards, [pegs](../src/tools/opengrid/core/fit.test.ts) at −0.15, 0 and +0.05 mm had zero seated overlap for Full and Lite. |
| Painel perfurado | Keep the 5 × 15 mm slot, 40 mm pitch and discrete shelf spacing. Retain measured panel thickness, tongue width and foot clearance. | [Fit limits](../src/tools/skadis/core/conventions.ts#L64) and insertion tests cover the lift, push and drop. |
| Sofá | Preserve the 4 × 1.5 mm groove and hinge references. Keep bounded hinge and rail clearances. | [Shared dimensions](../src/tools/sofa/core/conventions.ts) and tests for rail seating, hinge capture and bending stops. |

## Verification

At `4434fe7`, 289 tests passed in 18 suites with deep cases enabled. The numerical probes above supplement those tests. For the hardware probes, use 128-sided cylinders aligned with the hole axes. For the screw, use the threaded export solid and translate its head to the underside of the pocket roof. Measure the volume of the intersection with the plate. Run the suites from the repository root in Bash.

```bash
TMPDIR=/var/tmp pnpm exec vitest run --config vitest.deep.config.ts \
  src/tools/gridfinity/core/{lip,recess,magnets,thumbscrew,lid,drawers,joints.fit,slidingLid,clip}.test.ts \
  src/tools/gridfinity/chargers/core/holder.test.ts \
  src/tools/opengrid/core/fit.test.ts src/tools/skadis/core/mating.test.ts \
  src/tools/sofa/core/{hinge,sketchHinge,mating}.test.ts \
  src/tools/furniture/core/{assembly,fasteners,build}.test.ts
```
