# Project brief

## Hypothesis
A reverse-engineered GBA reference library plus a controlled asset pipeline can deliver a modern-looking, recognizable and visually coherent Legacy of Goku II scene with limited manual intervention. This is a proof of concept, not a full remake.

## Proposed slice (confirm against extraction)
- Gohan in the exact costume, hair, age and proportions of the selected in-game variant; one enemy actually present in the chosen map.
- One small traversable mountain/starting-area map section, preserving layout and relative scale; 10–15 reusable environmental asset types at most.
- Four directions minimum; eight only if justified by original movement/camera and cost. Idle, walk/run and attack for both characters; add hurt, special/Ki, defeat if the basic pipeline passes.
- Original/reference and remastered views of the same scene; fixed camera and world coordinates for comparisons. Minimal movement, collision, one NPC/enemy encounter and Ki effect for integration.

## Candidate art/tech direction (not yet approved)
HD-2D inspired by modern JRPGs: orthographic camera, anime-faithful characters, stylized 3D modular environments, restrained dynamic lighting. Compare rendered 2D sprites from a master rig with live cel-shaded 3D before locking representation. Godot 4 is the proposed engine; Blender is the authoring/render tool; FAL or equivalent is optional for initial geometry. No commitment to any paid provider, exact resolution, rig standard or engine render settings until evidence supports it.

## Non-goals
Full story, all maps, soundtrack remaster, full decompilation, multiplayer, shipping, combat overhaul and bulk asset production. No public distribution of DBZ IP or extracted ROM content without appropriate rights.

## Success
Two distinct approved characters, a coherent environment, and a documented repeatable pipeline meeting the scorecard and mandatory gates. If character generation cannot meet fidelity, consistency and effort thresholds, change the pipeline before expanding scope.
