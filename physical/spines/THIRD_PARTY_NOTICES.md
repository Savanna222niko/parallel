# Third-Party Notices

## stvlynn/spines (formerly stvlynn/cd-spine-art-skill)

- Repository: https://github.com/stvlynn/spines
- Original skill URL referenced by the task: https://github.com/stvlynn/cd-spine-art-skill
- Accessed: 2026-12-25 (via `https://cdn.jsdelivr.net/gh/stvlynn/spines@main/...` because direct GitHub access from the build environment was unavailable)
- Upstream package metadata: `package.json` (`"private": true`, `"type": "module"`), no `license` field. No `LICENSE` file was returned at access time; all rights remain with the upstream author. If the upstream repository later declares a license, this notice and the adapted files should be reviewed against it.

### Upstream material read and reused

1. `packages/spine` (TypeScript, no runtime dependencies)
   - Theme definitions (`paper`, `clay`, `steel`, `noir`, `grid`, `signal`, `midnight`, `candy`), palette/ink selection, jewel-case shell geometry, and the row/stack SVG composition.
   - Adapted into `renderer/spines/spine-core.js` as a browser ES module. The adaptation keeps the theme names and visual language, replaces outline-font text with system-font SVG `<text>`, adds numeric thickness from measured/estimated millimetres, and adds a `shell:false` mode for paper slipcases/Digipaks.
2. `skills/cd-spine-art/scripts/assemble.py` and `skills/cd-spine-art/requirements.txt`
   - Copied verbatim into `physical/spines/vendor/cd-spine-art/` for future manual assembly of uploaded/harvested spine scans. Not executed by the current runtime path.
3. `README.md` and repository layout
   - Read for integration analysis only; not redistributed.

### Not reused

- No upstream Node/TypeScript build chain, Cloudflare Worker code, pnpm workspace, font glyph atlas JSON, font binaries, or external npm dependencies were imported.
- Brand marks from Simple Icons, the Sunbeam design system and upstream fonts mentioned in the upstream README are not bundled by this module.

### Upstream URLs referenced

- https://github.com/stvlynn/spines
- https://cdn.jsdelivr.net/gh/stvlynn/spines@main/README.md
- https://cdn.jsdelivr.net/gh/stvlynn/spines@main/package.json
- https://cdn.jsdelivr.net/gh/stvlynn/spines@main/packages/spine/src/...
- https://cdn.jsdelivr.net/gh/stvlynn/spines@main/skills/cd-spine-art/SKILL.md
- https://cdn.jsdelivr.net/gh/stvlynn/spines@main/skills/cd-spine-art/scripts/assemble.py

## Album data and reference material

Product metadata and public images used to reconstruct the 《七里香》 spine are listed with source URLs and match confidence in `physical/spines/releases/jay-chou-qilixiang-tw-2004-cd-vcd/release.json`. Those images and metadata remain the property of their respective owners and are used only as internal reference/research records; `RECONSTRUCTED` output is an original SVG reconstruction, not a copy of an original scan.