# Copy this prompt into Codex IDE

Act as the senior implementation engineer for this repository. Read AGENTS.md and all linked project documents, especially docs/PHASE_1.md and PROGRESS.md. Execute **only Gate 1A**.

Inspect the local environment, initialize Git if absent, verify ignore rules before any staging, and locate the ROM in roms/. Run the provided inspection script. Inspect and pin Arefu/Legacy and DragonByteZ; verify their actual build requirements, supported ROM variants and licenses. Obtain dependencies locally where safe and approved, build/test the tools as applicable and try read-only compatibility checks on the supplied ROM. Do not alter the ROM, force an unsupported header, download a substitute ROM, or start art/gameplay work. Use mGBA for a local boot/reference check if available. If a GUI step cannot be automated, specify the smallest necessary action for me.

Maintain progress, decisions and reproducibility logs. Create docs/PHASE_1_REPORT.md using the template in docs/PHASE_1.md. Include actual commands, results, evidence paths, limitations and one recommendation. If blocked, provide a precise diagnosis and alternatives. Stop after Gate 1A and ask me to share the report for review. Do not advance to extraction or generate assets until I approve the next gate.
