# Roadmap — gated milestones

| Gate | Work | Evidence / stop condition |
|---|---|---|
| 1A | ROM validation, tool inspection and compatibility | Report with hashes, tool versions, actual tests, blocker if any; owner review before 1B |
| 1B | Extract character and environment references | Gohan contact sheet, enemy reference, map capture, tile inventory, metadata and source-vs-reconstruction comparison |
| 2 | Art direction | 2–3 style studies based on the same ROM references; chosen design and art bible locked by owner |
| 3 | Gohan master | Turnaround, rig/mesh check, shader and in-game-size preview; approve one master |
| 4 | Animation factory | Four-direction idle/run/attack, contact sheets and clips, comparison of baked sprites vs live 3D; choose representation |
| 5 | Environment | Modular kit, tile-to-module mapping, map reconstruction, scale/collision check |
| 6 | Integration | Godot playable slice, original/remastered comparison, basic combat and visual QA |
| 7 | Replication | Second distinct character using the same pipeline; measure effort, cost and quality; final go/no-go |

## Review bundle at every gate
- Update PROGRESS.md and DECISIONS.md. Write `docs/PHASE_<gate>_REPORT.md` (Phase 1A specifically `docs/PHASE_1_REPORT.md`). State what ran, what passed, what failed, known limitations, recommended next action and explicit approval request.
- Include artifact paths, source and tool versions, commands, test logs, and visual evidence where relevant. Use `reviews/<gate>/` for local images/video/logs; do not commit them.
- For visual gates: original/reference vs candidate at same orientation, both at native display size and enlarged; contact sheets with labels; short loop clips for motion; scorecard and unresolved defects. Use identical camera/pose where comparison requires it.
- For reproduction: log human time, agent/tool time, paid credits/cost, rejected candidates and manual corrections separately. No invented budgets or promised throughput.
