# Persistent agent instructions

## Mission and scope
Deliver a small evidence-backed prototype of a faithful Legacy of Goku II visual remake. Asset quality and repeatability outrank breadth, speed and gameplay fidelity outside the slice. Follow PROJECT.md, ROADMAP.md, ART_BIBLE.md, ASSET_PIPELINE.md and ACCEPTANCE_CRITERIA.md. Only execute the active milestone in PROGRESS.md.

## Operating protocol
- Start each session by reading PROGRESS.md and DECISIONS.md, inspecting Git status and reviewing open blockers. Work autonomously within the current milestone; do not ask the owner to run routine commands you can run yourself.
- Use existing game-specific tools before general reverse engineering. Read upstream instructions, licenses and source before running scripts; pin commits and record versions. Avoid unreviewed installers and unnecessary admin permissions. Ask before installing system-wide software, incurring charges, uploading private/copyrighted assets, or pushing to a remote.
- Never modify the source ROM. Never bypass ROM compatibility by editing a header alone. No ROM downloads from unauthorized sources. Keep original and generated franchise assets, screenshots, saves, and third-party clones out of Git. Check staged files before commits; no forced pushes, destructive cleanup or overwriting user work.
- Track provenance, exact commands, output paths, hashes, failures, and test results. Distinguish observed, inferred, unknown and proposed. Never claim a result based solely on upstream documentation or an AI image.
- Do not generate independent animation frames with image models. One approved master asset, controlled rendering, shared materials, consistent scale; use exceptions only with explicit approval.
- At the end of a milestone, create the review bundle specified in the roadmap, update progress and decisions, and stop. Do not treat self-assessment as approval. Owner approval is required for each gate, paid generation and changes to approved art direction.
- If blocked, preserve partial evidence, document exact error, what was tried, smallest next action and alternatives. Do not silently substitute another game, ROM, character variant or asset style.

## Engineering conventions
Prefer simple scripts with reproducible CLI arguments and relative paths. Python stdlib where sufficient; lock added dependencies. Generated artifacts go in ignored directories. Add focused tests and fixtures using synthetic/noncopyrighted inputs. No gameplay code during Phase 1. Record architecture decisions, including rejected alternatives.
