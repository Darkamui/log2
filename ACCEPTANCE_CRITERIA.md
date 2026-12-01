# Acceptance criteria

## Mandatory pass/fail checks
- Phase 1: input SHA-256 recorded and unchanged, tool compatibility actually tested, no guessed extraction. Extracted samples verified against original emulator evidence before claiming Phase 1 complete.
- Identity: exact variant, approved silhouette/hair/costume/accessories/colors, no major unexplained deviations in any direction.
- Motion: same master in all frames; no identity drift, unintentional clipping, flicker, inconsistent size or pivot jitter. Idle/run loops close; attacks have intentional anticipation/contact/recovery. Review at normal speed and frame-by-frame.
- Environment: no conspicuous seams, scale mismatch or missing gameplay-critical landmark; walkable boundaries match original within documented prototype scope.
- Reproducibility: second distinct character produced with same pipeline/presets; regenerate an accepted local asset export with no undocumented steps. Record nondeterministic external generation and cache accepted masters. No unsupported claim of pixel-exact output across hardware.
- Provenance: inputs, tool versions, settings, scripts, manual changes and costs recorded; no raw franchise assets committed.

## Scorecard (owner review, 0–10 each)
| Criterion | Weight | Evidence |
|---|---:|---|
| Original design fidelity | 25% | Source vs candidate, identity checklist |
| Character and motion consistency | 25% | Turnarounds, loops, contact sheets |
| Visual quality | 20% | In-context and enlarged views |
| Environmental coherence | 15% | Map and kit comparison |
| Pipeline reproducibility | 15% | Second character, repeat run and effort log |

Weighted total = sum(score / 10 × weight). Target >=85/100, no mandatory failure, fidelity and consistency each >=8/10. 0=absent, 5=usable with obvious defects, 8=strong with minor issues, 10=no material defect found in reviewed scope. Do not score untested items as passes. Before full slice completion mark untested dimensions N/A, not zero or 10; report gate-specific pass/fail instead of claiming a final weighted score. Final approval belongs to owner.

If failed: identify whether generation, mesh, rig, shader, camera, layout or animation is responsible. Change one variable at a time; retest same comparison and regress prior approved results. Stop expanding until corrected.
