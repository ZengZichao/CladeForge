<!-- AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md -->

# CladeForge Documentation

> 中文版：[README_ZH.md](./README_ZH.md)

This directory is the entry point to CladeForge's public documentation. The repository publishes
application source code, tests and user-facing software documentation. Internal development
plans, review documents and fix reports are kept outside the repository.

## Start here

| Goal | Document |
|---|---|
| Learn the application feature by feature | [User Manual (English)](./MANUAL_EN.md) · [中文](./MANUAL_ZH.md) |
| Read or write `.cladeforge.json` files | [Project file format](./FORMAT.md) |
| Check canonical interface wording | [UI glossary (English)](./UI_GLOSSARY_EN.md) · [中文](./UI_GLOSSARY.md) |
| Consult historical domain terminology | [Glossary (Chinese)](./GLOSSARY.md) |
| Follow interface-copy conventions | [UI style guide (Chinese)](./UI_STYLE_GUIDE.md) |
| Reproduce third-party algorithm comparisons | [Cross-check guide (English)](../scripts/cross-check/README.md) · [中文](../scripts/cross-check/README_ZH.md) |
| Build, test or contribute | [Contributing guide (English)](../CONTRIBUTING.md) · [中文](../CONTRIBUTING_ZH.md) |
| Review release history | [Changelog](../CHANGELOG.md) |
| Understand how AI tools were used | [AI-use provenance](./AI_PROVENANCE.md) |
| Report a security issue | [Security policy](../SECURITY.md) |
| Cite or license the software | [Citation metadata](../CITATION.cff) · [License](../LICENSE) |

## Documentation conventions

- **Paired documents stay in sync.** Every row marked *Paired — required* in the documentation
  language matrix of [CONTRIBUTING.md](../CONTRIBUTING.md) is one document delivered in English
  and Chinese. Edit both sides in the same change, with the same section structure, tables and
  numbers.
- **The UI glossary is normative.** [UI_GLOSSARY.md](./UI_GLOSSARY.md) is the single source of
  truth for interface terminology; [UI_GLOSSARY_EN.md](./UI_GLOSSARY_EN.md) mirrors it entry for
  entry. Other documents follow those terms.
- **Public documentation only.** Add user-facing manuals, references, policies and contributor
  guides here. Keep working plans, review records and fix reports out of the repository.