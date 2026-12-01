# Asset pipeline

## 1. Source capture and normalization
Use known game-specific extractors; validate against mGBA. Retain raw extracted PNGs and native palette indices when available. Record ROM hash, tool version, asset IDs/offsets if known, map IDs, frame dimensions, timing, pivots, direction, transparency, source paths and confidence. Do not invent missing metadata. Export nearest-neighbor enlarged contact sheets separately; do not overwrite originals.

## 2. Reference and concept
Build an identity checklist from source. Assemble a contact sheet and draft turnaround; ChatGPT ImageGen or another approved tool can produce concepts using the exact references. Review front/back/side/3/4 consistency manually; regenerate or correct discrepancies before 3D generation. Keep the chosen image and all generation metadata, model/version, prompt, references, seed if exposed, job ID and output hash. Hosted AI is not guaranteed deterministic; cache accepted outputs. External upload/spending requires owner approval.

## 3. Character master
Generate a candidate mesh from approved reference views if suitable; otherwise model/refine manually in Blender. Check silhouette, topology, textures, normals, skin weights, deformation, feet and hands. Clean meshes and define materials in a shared library. Normalize scale and rig conventions. Use a shared skeleton only where anatomically compatible. Use Blender/Mixamo or suitable authored motion after checking rig fit and licenses. Reject poor generation rather than accumulating compensating hacks. Preserve editable `.blend` and interchange `.glb`/`.fbx` where relevant.

## 4. Render/animation factory
Create parameterized Blender scripts: master path, action, direction, frame count/rate, camera, render preset, output path. Use a locked camera/light, transparent background, ground pivot, consistent framing, padding, color management and alpha handling. Render idle/run/attack in each required direction from the same rig; test loops and contact frames. Export sprite atlas + per-frame metadata (rect, pivot, duration, direction, action) if sprite approach wins. Compare live cel-shaded 3D with baked sprite rendering at identical visual scale. No frame-by-frame generative AI. Store render preset and animation source versions; rerun on a second asset.

## 5. Environment factory
Map original tile IDs and rules to reusable modern modules. Prototype the smallest kit: terrain, path, cliff, vegetation, rocks, transitions and landmarks as supported by chosen map. Modular dimensions and origin convention must fit the extracted grid. Generate geometry/material variants only within locked style. Keep original collision and navigation masks as separate semantic data. Build layout programmatically where possible; record unavoidable manual placements.

## 6. Integration and QA
Use Godot after art gates. Keep source and runtime assets separate. Choose a shared world coordinate system so original/remastered views compare directly; record any simplification of the original engine. Run automated metadata/atlas/missing-file/bounds/pivot checks and visual comparison. Benchmark real target PC (hardware and settings recorded) rather than claiming performance from still images. Store local screenshot and motion evidence. Re-run pipeline after changing presets.

## Asset registry
`ASSET_REGISTRY.json` is a tracked metadata index; no raw assets or sensitive paths. Use one record per source-to-modern mapping. Required fields when available: stable id, source variant/ROM hash, source location and tool, source/modern local paths and hashes, status, approved design/master/preset IDs, QA evidence, known issues. Unknown values null, not guessed. Status progression: planned → extracted → reference_approved → master_approved → rendered → verified. Track rejections separately. Do not mark verified until gate approval. Avoid committing copyrighted dialogue or asset data.
