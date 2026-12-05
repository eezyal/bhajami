# bhaJami Workspace Rules

## 1. Visual & Devotional Aesthetic
All 8 devotional palettes (default light **Prasanthi Dawn** `#FDF8F0` / `#C4631D` and default dark **Mandir Sandhya** `#14100E` / `#FFB300`) MUST preserve an authentic Sathya Sai devotional vibe with WCAG AA contrast.

## 2. Pitch & Musical Data Standard
- Always display pitches in **dual Pancham (`1–7`, including half-steps like `1.5`, `4.5`, `6.5`) AND Western (`C–B`) notation** (e.g., `2 Pancham / D`, `6 Pancham / A`).
- Respect Gents (`2 Pancham / D`) and Ladies (`6 Pancham / A`) reference defaults cleanly.

## 3. Data Provenance & Scraping Etiquette
- All curated lyrics/notation/glossary sourced from `sairhythms.sathyasai.org` MUST retain explicit SSSIO source attribution (`sourceUrl`).
- Polite rate limiting (`>= 1.0s` delay per uncached GET request) is mandatory. Never call or spoof `/song/signup/api`.

## 4. Firebase & Security Rules
- Active Firebase / GCP project: `saibhajanverse` (owner: `pschax@gmail.com`).
- Always delegate `firestore.rules` edits to the `firestore-rules-author` subagent.
- Always run `npx -y firebase-tools@latest ...` from the workspace root (never `/`).

## 5. Modern Web Guidance Baseline
- Use `<meta name="color-scheme" content="light dark">` + synchronous inline FOUC script and `light-dark()` with `@media (prefers-color-scheme: dark)` fallback.
- Use native `<dialog closedby="any">` with `showModal()`, `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, `returnValue = ''` reset, and pointer coordinate fallback.
- Use `:is(:user-invalid, .user-invalid-fallback)` and `data-error` → `aria-describedby` syncing for form validation.
- Use `focusgroup="tablist nomemory"` + `aria-selected` border-bottom shape indicator + `hidden="until-found"` with inner panel wrappers for tabs.
- Use `container-type: inline-size` with sticky headers and stacked `@container (width < 600px)` card layout for data tables.

## 6. Mandatory Documentation Sync on Feature Changes
Whenever any feature, schema change, API route, security rule, CLI script, or test suite is added or modified, ALWAYS update the workspace's living docs in the same task/turn before concluding:
- [README.md](./README.md) — user/developer capabilities, environment variables, and verification commands.
- [LDD.md](./LDD.md) — system architecture, Mermaid diagram, Firestore collections & security rules, shared algorithms, Web/Mobile components, and API contracts.
- [HANDOFF-5.md](./HANDOFF-5.md) (or latest active handoff document) — live Cloud catalog snapshot, completed phase/feature summaries, upcoming roadmap, guardrails, and exact test commands.

## 7. Multi-Language & Writing-System Policy (Current & Future Languages)
- **Universal Roman Default**: Regardless of bhajan language, **Roman** (`script: 'roman'`, index `0`) is ALWAYS the canonical base script and fallback baseline. Community fixes or Admin approvals targeting derived/native scripts MUST preserve the Roman `lyricsSet` intact and scope diffs, pre-fills, and moderation views strictly to the targeted script (`findResolvedLyricsSetForScript`).
- **Indian-Origin Languages** (`Sanskrit`, `Hindi`, `Tamil`, `Telugu`, `Kannada`, `Malayalam`, `Marathi`, `Gujarati`, `Punjabi`, `Bengali`, `Assamese`, `Odia`): Transliterate from Roman into canonical **Devanagari** (`script: 'devanagari'`, `language: 'Devanagari'` for non-Sanskrit/Hindi regional tracks), from which `resolveBhajanLyricsSets` deterministically derives all 8 regional Indic scripts (`Telugu`, `Tamil`, `Kannada`, `Malayalam`, `Gujarati`, `Gurmukhi`, `Bengali`, `Assamese`), while still honoring any `source: 'curated'` regional override (`telugu`, `tamil`, etc.) at top priority.
- **Latin-Script Languages** (`English`, `Spanish`, and future Latin-alphabet languages preserving diacritics/accents such as `á é í ó ú ü ñ ¡ ¿`): Excluded from Indic/Devanagari transliteration; stored in canonical `roman` (displayed natively as `English` / `Spanish` or `Roman (Spanish)` in mixed contexts).
- **Non-Indic Non-Latin Languages**:
  - **Japanese**: Stored in `roman` (Romaji) plus native `japanese` (Kanji+Kana `日本語`) via batch or instant transliteration, or deterministic Romaji→Kana fallback (`japanese-script-convert.ts`).
  - **Future Non-Latin Languages** (e.g., **Chinese** `cjk`, **Russian** `cyrillic`, **Korean**, **Arabic**): Keep `roman` (Pinyin/transliterated Latin) as canonical baseline (`index 0`), store the native writing system as an additional `lyricsSet` (`script: 'cjk' | 'cyrillic' | 'arabic'`, distinguishing Japanese Kana `japanese` vs Hanzi/Hanja `cjk`), add matching `LYRICS_SCRIPT_OPTIONS` + Unicode detection + prompt/verifier gates, and exclude them from Indic/Devanagari transliteration.
