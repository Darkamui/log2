# Art bible — draft, pending Gate 2 approval

## Reference hierarchy
1. Extracted original game sprites, palettes, map and emulator capture for the exact selected variant.
2. Matching era/costume official reference art if lawfully available and locally stored; document provenance.
3. Approved new turnaround and master model. Never let generic anime imagery override the first two. Low-res ambiguities must be logged; owner resolves material design choices.

## Immutable identity vs modernization
Preserve hair silhouette, facial identity, costume construction, color regions, accessories, age, body proportions, environmental motifs and relative scale. Modernize texture/shading, lighting, edge quality, animation fluidity and environmental detail without inventing new costume elements or altering map layout. Maintain palette swatches from source, then approve any changes in hue/saturation under a neutral light.

## Character standard
Create one approved turnaround (front/back/left/right and 3/4), neutral pose, consistent orthographic projection and flat lighting. Lock silhouette, costume seams, color assignments, height and scale. Record per-character deviations for differing builds. Maintain a source master mesh/rig with editable materials and versioned exports. Character design review must include face/hair closeups and a small gameplay-size silhouette. Reject drift, invented logos, excessive realism, distorted hands or inconsistent accessories.

## Scene standard (to be calibrated)
Use a shared camera rig, floor plane, tile-to-world scale, neutral lighting QA scene, material library and color-management settings. Compare possible camera angles against original screenshots; choose one and record numeric settings. Establish texel density, outline widths, lighting rules, target sprite resolution or live-render parameters from a test scene. No conflicting camera/perspective between assets. Distinct asset silhouettes must remain readable at actual gameplay size.

## Environment
Preserve original paths, cliffs, doors, boundaries and gameplay-relevant landmarks. Use repeated modular assets with controlled variants. Ensure terrain seams, consistent scale, edge transitions and collision boundaries. Do not mix photoreal textures with stylized characters.

## Lock before bulk generation
Record chosen camera projection/angle, units/tile ratio, palette, shader version, lighting, texture density, target resolution, rig convention, export settings and approved reference IDs in DECISIONS.md. Values not yet tested remain TBD. Reopen locked values only with an explicit decision and regression comparison.
