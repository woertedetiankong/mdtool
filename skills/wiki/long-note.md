# Long Notes (`/wiki 长文` or `/wiki long`)

A long note is one page on one topic, read from top to bottom or searched. **Write one only when the user says `长文` or `long`** (or plainly asks for a long-form article); everything else is saved as cards (`{{SKILL_DIR}}/SKILL.md`, Mode 1), and a conversation with a lot in it is not a reason to switch. For an article told as an animated page, `/wiki 长文 动画 <source>`, see `{{SKILL_DIR}}/explainer.md`.

SKILL.md's Ironclad Rules and Mode 1's Steps 3, 5 and 6 (conflicts, `_index.md`, commit) apply, and so does Step 4's rule for archiving images.

## Where it goes

Read `<WIKI_DIR>/_index.md` first. **Prefer merging**: if a closely related long note exists, read it in full and make targeted edits; never create a near-duplicate, and never overwrite what the user wrote without reason. Otherwise create `<WIKI_DIR>/topics/<domain>/<slug>.md` (e.g. `topics/backend/kafka-rebalance.md`; at most two directory levels; slugs use lowercase letters, digits and hyphens only), and list it in `_index.md` under its domain: `- [[slug]] — One-sentence summary of what it covers (\`topics/.../slug.md\`)`. Leave the `## 从这里开始` / `## Where to start` map at the top to `/wiki organize`, except to add one line when you open a brand-new domain. Never merge a card into a long note.

## How it is written

1. **Required YAML frontmatter**: Every note under `topics/` must start with clean YAML frontmatter (`name` matches the filename stem; `description` summarizes in one sentence what the note covers and when to consult it):
   ```markdown
   ---
   name: <slug-matching-filename>
   description: <One sentence describing what this note covers and when to consult it>
   tags: [tag1, tag2]
   updated: YYYY-MM-DD
   source: <Antigravity | Claude Code | Codex>
   ---
   ```
2. **Write for a reader who has only the wiki**: a future session will read this note without today's conversation, so name things concretely (exact error messages, commands, config keys, versions, file paths) and date conclusions that can go stale.
3. **Do not force a single rigid body template**: Organize headings, structure, and tone freely based on the conversation content and any style the user requests (e.g., conceptual walkthrough, debugging record, architecture comparison, quick command checklist, source-code tour, study Q&A, or plain-language explainer). Keep the signal-to-noise ratio high—skip filler, keep code snippets minimal and focused, and cross-link related notes with `[[slug]]`. Supporting detail that a reader only needs when looking something up (a table of every result, a derivation, a long log) can go in a block that MDTool shows closed until it is opened: `> [!DETAILS] <what is inside>`, an empty `>` line, then the content with `> ` before each line. Never fold a conclusion, a caution or a `CONFLICT` (a solve record folds its answer on purpose: SKILL.md, Mode 7).
4. **Long notes open with their current conclusions**: once a note grows past about 8,000 characters, it starts (right after the frontmatter) with a `## 当前结论` section (`## Current picture` in English wikis) of at most 30 short lines: the conclusions a reader most likely needs, current ones first, each with its date or source; one line per `CONFLICT` and per superseded conclusion in the note; and a last line naming the note's other sections. Details stay below under topical headings, one fact per line. When your change alters a current conclusion, update the matching line there too.

## Diagram conventions

MDTool renders both formats natively and preserves them on Word export:

- **System architecture / layered component diagrams (prefer native ` ```svg `)**: draw every diagram in the same plain language, so all figures in the wiki read as one set and sit well on MDTool's page: an ink line drawing in a printed book, not a coloured dashboard.
  - **Canvas**: `viewBox="0 0 720 <height>"` (the reading column is about that wide, so type keeps its real size), no background rectangle, drawing flush to the edges. Only `<rect>`, `<path>`, `<line>`, `<text>` and one or two arrowhead `<marker>`s, with colours and sizes as plain attributes: **never `<foreignObject>`, `<style>`, filters, shadows or gradients**, so Word's right-click "Convert to Shape" keeps every piece editable.
  - **Colour carries meaning, never decoration**: titles and main arrows in ink `#1e1c19`; secondary text and minor arrows `#57514a`; card borders `#d6cdbe` (1px) on warm white cards `#fffdf8`; group panels filled `#efe8dc` with no border. One accent, `#23695f`, for the single thing the diagram is about (the border and label of its panel, or one filled box with white text). Amber `#85560f` only for a warning or conflict, red `#b0302a` only for a failure. Do not give groups different colours just to tell them apart: position and labels do that.
  - **Type**: `font-family="-apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"`; card titles 13px weight 600, second lines 11px, group labels 12px weight 600; commands and paths in a monospace family. Text is left-aligned 14px inside its card. Before placing a label, estimate its width (a Chinese character is about one font-size wide, a Latin letter about 0.6) and keep that 14px margin on both sides.
  - **Shape and layout**: cards `rx="6"`, panels `rx="10"`; boxes in one row share a height and their edges line up across panels; 8–14px between cards, 48px or more between panels that an arrow with a label crosses.
  - **Arrows**: horizontal and vertical only, turning at right angles (`<path d="M … V … H …">`), 1.2px, small filled arrowhead; a fork or a merge shares one trunk; an arrow's label goes beside the line in 11px, never on it.
  - **Restraint**: no emoji or icons, at most about a dozen cards; a bigger system is two diagrams.
- **Sequence diagrams / state machines / lightweight flowcharts (use ` ```mermaid `)**: Keep node labels concise; wrap labels with parentheses or special characters in double quotes, e.g., `A["Redis (Master)"]`; prefer vertical `flowchart TD` to avoid overly wide graphs. Do not set colours (`style`, `classDef`, `%%{init}%%` themes): MDTool draws every Mermaid diagram in its own palette, light and dark. Say things with shape instead: `{"…"}` for a decision, `(["…"])` for a start or an end, `[("…")]` for stored data.
