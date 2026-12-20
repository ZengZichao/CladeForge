<!-- AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md -->

# AI-use provenance

This project was developed with the assistance of generative-AI tools. The tools
used, the underlying LLMs and what they were used for are listed below. Every
AI-generated change was reviewed and tested by the author, who takes full
responsibility for it.

## Source-file marker convention

Source files that were substantially written or rewritten with AI assistance
carry a one-line `AI-PROVENANCE` marker in their header. The marker is a
provenance signal, not an exhaustive per-file audit:

- A file without the marker may still have received AI-assisted edits (a small
  fix, a review response, a test addition). Its absence does not mean "no AI
  involvement".
- The marker may remain on a file that was later edited mainly by hand.
- The authoritative record is this document and the statement that AI tools
  were used across the project, not the marker. The list of tools and models is
  a union of the environments used, not a claim that any one tool wrote any one
  file or sentence.

This is deliberately weaker than "every file carries a marker": the latter was
false (roughly two thirds of the source files carry one), and inventing markers
for files that were not substantially AI-written would make the signal less
truthful, not more complete.

## AI tools used

- DeepSeek Harness
- Qoder
- ZCode
- Kimi Code
- TRAE
- Codex
- Claude Code
- VSCode
- WorkBuddy
- CodeBuddy
- CatPawAI

## LLMs used

- DeepSeek
- Kimi
- GLM
- Qwen
- ChatGPT
- LongCat
- Hy3
- Hy4
- Xiaomi MIMO

## What the AI was used for

- Writing code — features, bug fixes and tests
- Writing software documentation — README, user manual, review reports
- Preparing the 2026-12-09 revision (v0.4.0): code corrections and manuscript
  edits were drafted with DeepSeek Harness (DeepSeek V4) and reviewed by the
  author, who accepts responsibility for every change.

## What this record can and cannot establish

The tool list is the union of the environments used across the project; the
session logs that would tie a specific tool or model to a specific file or
sentence were not kept, and no such attribution is claimed. The list is
therefore a statement of the tools involved, not a per-file audit.

Tests cover code behaviour: model functions, exporters, parsers and the
interface paths exercised by the suite. They do not verify prose, figure
content, literature claims or the correctness of a scientific interpretation.
Those were checked by the author, and the manuscript's data-availability and
limitations statements say what was and was not evaluated.
