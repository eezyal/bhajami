# bhaJami Pre-Launch Handoff 2

## 1. Project, Repository & Conversations
- **Workspace root**: `/Users/chax/.gemini/antigravity/scratch/bhajami`
- **GitHub**: `https://github.com/eezyal/bhajami.git` (`main` branch, latest code commit prior to this handoff: `2efb85c`)
- **Firebase project**: `saibhajanverse` (`.firebaserc`). Local Admin credentials are not stored on disk; Firestore write jobs run in GitHub Actions via [daily-catalog-sync.yml](file:///Users/chax/.gemini/antigravity/scratch/bhajami/.github/workflows/daily-catalog-sync.yml) using `FIREBASE_SERVICE_ACCOUNT_JSON`. Read-only Firestore REST queries work locally without credentials. Security rules are deployed with `npx -y firebase-tools@latest deploy --only firestore:rules --project saibhajanverse`.
- **Conversation chain**:
  - Prior handoff: [HANDOFF.md](file:///Users/chax/.gemini/antigravity/scratch/bhajami/HANDOFF.md)
  - Conversation 1 (ingestion, playback, initial pre-launch fixes): [Conversation 1](conversation://a29845f2-b154-4b13-8d94-6a331f53689e)
  - Conversation 2 (auto-resolver, Indic proximity engine, cross-language linking): [Conversation 2](conversation://5d2c941c-abbc-49e1-9f4c-14839f77dd5c)

---

## 2. Live Cloud Catalog State (`catalogMeta/latest`)
Verified live after run `46335001029` (`v28`, updated `2026-11-30T01:28:15Z`):
- **Version**: `v28` across `7` shards
- **Total bhajans**: `3,418`
- **Verified Sai Rhythms**: `2,977`
- **YouTube videos**: `1,445`
- **Bhajan Downloader / local recordings**: `377`
- **Missing lyrics**: `172`
- **Needs verification (Admin Queue)**: **`104`** (all `104` are remaining `MANUAL_REVIEW` items):
  - `moderate_or_low_lyrics`: `52`
  - `multiple_competing_targets`: `19`
  - `low_title_proximity`: `14`
  - `source_missing_lyrics`: `12`
  - `different_raga`: `5`
  - `too_few_lyric_lines`: `2`
- **Clearance logs**:
  - Local JSONL (`apps/web/data/duplicate-clearance-log.jsonl`, `416` lines) is `.gitignore`d and not checked into GitHub.
  - Admin manual `keep_distinct` decisions and auto-resolver pair blocks live in Firestore `doNotMergePairs/{pairKey}` (`{ entityA, entityB, note, reason, createdBy, createdAt }`).

---

## 3. Core Architecture & Product Decisions (Conversations 1 & 2)

### Playback, UX & Stream Behavior
- **Audio-first sticky player (`06cee61`, `7f751d1`, `0534ae7`)**: Default to audio playback with a sticky Audio/Video mode toggle. When minimized while browsing other views, YouTube playback stays alive inside a YouTube-TOS-compliant `200x200` bottom dock with inline scrollable lyrics, script switcher, and track metadata.
- **Streamlined UI (`9a983d7`)**: Removed Studio UX, public source statistics, and redundant app-title subtitles. Added multilingual `BhaJamI` splash sequence and EAS / Firebase App Hosting launch config (`eabe893`).
- **Default recording preference on merges (`f78f1be`)**: Strict 5-tier vocal priority implemented in `pick_default_recording` inside [auto_resolve_duplicates.py](file:///Users/chax/.gemini/antigravity/scratch/bhajami/tools/catalog-pipeline/auto_resolve_duplicates.py):
  1. SSS Media Centre Audio (`sssmediacentre_bhajan_a_day`, non-karaoke/non-instrumental)
  2. SSS Bhajans YouTube Video (`youtube_sss_bhajans`, embeddable, vocal)
  3. Prasanthi Mandir Live Video (`youtube_prasanthi_mandir_live`, embeddable, vocal)
  4. Sai Rhythms default first vocal Audio (`sairhythms_ref`, direct audio)
  5. Sai Rhythms default first vocal Video (`sairhythms_ref`, YouTube)

### Track Taxonomy, Deity Normalization & Auth/Rules
- **Track isolation (`8dbb6e2`)**: Added `trackType` (`bhajan` | `instrumental` | `karaoke` | `special`). Instrumental and karaoke tracks are kept out of Random Stream and never merged into vocal bhajans, preserving room for a future dedicated Karaoke / Instrumental mode.
- **Deity normalization (`f68aa4a`)**: Legacy `"Anjaneya"` deity tags normalized to `"Hanuman"` across the ingestion pipeline, Firestore backfill, and client filters.
- **Auth & Firestore Security Rules (`9d8af23`, `644a26d`, `69e3896`, `d42d7db`, `7d4a3b6`, `d00c473`)**:
  - Admin queue gated to verified `pschax@gmail.com` (case-insensitive) or custom admin claim.
  - Google Sign-In includes redirect fallback and unauthorized-domain diagnostics.
  - `isValidBhajan` in [firestore.rules](file:///Users/chax/.gemini/antigravity/scratch/bhajami/firestore.rules) is compacted under the 1,000-expression Firestore rules limit and validates optional `relatedLanguageVersions` lists (`<= 25`). **Constraint**: Always edit `firestore.rules` via the `firestore-rules-author` specialist subagent.

### Duplicate Resolution & Daily CI Automation (`fdd66b6` -> `2efb85c`)
- **Daily cron pipeline (`4c36cec`)**: [daily-catalog-sync.yml](file:///Users/chax/.gemini/antigravity/scratch/bhajami/.github/workflows/daily-catalog-sync.yml) runs `check_duplicates.py`, immediately followed by `auto_resolve_duplicates.py --source firestore --apply --publish-firestore --max-writes 2500`, and then `index_builder.py` to rebuild `catalogMeta/latest` + shards.
- **Safety gates in [auto_resolve_duplicates.py](file:///Users/chax/.gemini/antigravity/scratch/bhajami/tools/catalog-pipeline/auto_resolve_duplicates.py)**:
  - Never auto-merge docs with conflicting ragas (`different_raga`).
  - Never auto-merge 1-line namavali vs multi-stanza bhajan *unless* an explicit repeat cue such as `(4)` proves repetition equivalence (`f78f1be`).
  - Never auto-merge shared-recording false positives when lyrics overlap `< 0.40` (`AUTO_KEEP_DISTINCT`).
  - Safe second-pass rules (`a860efc`) handle high lyrics overlap (`>= 0.85` with `title_prox >= 0.50`) and truncated titles (`title_prox >= 0.96` with `lyr_sim >= 0.70`) when body similarity passes (`>= 0.45`).
  - Always preserve `bhajamiOverride: true` and strip Prasanthi Mandir schedule footers (`ac50b4d`).
- **Concurrency note**: `daily-catalog-sync.yml` uses `concurrency: { group: daily-catalog-sync, cancel-in-progress: false }`, so manual runs (`workflow_dispatch`) queue behind any in-flight scheduled Sai Rhythms crawl (`~50–55m`).

### Cross-Language Editions (`d00c473`, `2efb85c`)
- Bhajans that share meaning/tune across languages (e.g., Japanese, English, Spanish vs Sanskrit / Hindi) are **never merged**. Instead they are marked `matchStatus: "verified"`, paired in `doNotMergePairs`, carry explicit `language` metadata, and maintain N-way bidirectional links in `relatedLanguageVersions: RelatedLanguageVersion[]` (`{ bhajanId, title, language }`).
- Web ([StreamRadioView.tsx](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/src/components/StreamRadioView.tsx), [JamStudioClient.tsx](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/src/components/JamStudioClient.tsx)) and Mobile ([App.tsx](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/mobile/App.tsx)):
  - Surface `Language` badges/hints in Stream headers, mini dock metadata, Home search results, and Liked cards.
  - Render `Note: The <Language> version of this bhajan is here.` at the end of both expanded and mini lyrics sections where clicking `here` navigates directly to the alternate bhajan in-app via `openBhajanById` (using `pinnedStreamEntry` queue pinning on mobile so filter settings never block navigation) — never linking to Sai Rhythms or external sites.
- CI backfill (`collect_logged_language_link_patches` in `auto_resolve_duplicates.py`) reads both local JSONL and Firestore `doNotMergePairs` idempotently so manual admin clears also stay linked.

---

## 4. Indic Phonetic & Proximity Engine (`083f03f`)
- **Single-source spec**: [indic-phonetics.json](file:///Users/chax/.gemini/antigravity/scratch/bhajami/packages/shared/data/indic-phonetics.json) drives both TypeScript ([phonetics.ts](file:///Users/chax/.gemini/antigravity/scratch/bhajami/packages/shared/src/phonetics.ts)) and Python ([phonetics.py](file:///Users/chax/.gemini/antigravity/scratch/bhajami/tools/catalog-pipeline/phonetics.py)), enforced by `npm run test:phonetics`.
- **`indicPhoneticSkeleton` normalization rules**:
  - Strips diacritics, inline refrain cues (`[ ... ]`), and repetition markers (`(4)`).
  - Folds diphthongs (`ow`/`ou` -> `au`, `ayee`/`ayi` -> `ai`) and terminal `-ey` (`rey`/`dey`, `bhajorey` -> `bhajore`, `harey` -> `hare`).
  - Folds vowel length (`aa`->`a`, `ee`/`ii`->`i`, `oo`/`uu`->`u`), consonants (`w`->`v`, `x`->`ksh`, `z`->`j`), consonant+`ru`/`ri` (`krishna`/`krushna`), aspiration (`bh`/`ph`/`th`/`dh`/`kh`/`gh`/`chh`/`jh`), sibilant/palatal (`sh`->`s`, `ch`->`c`), doubled consonants, and trailing schwa (`a` after consonant for words >3 chars).
  - Supports **adjacent compound-word gluing** (`japo + rey == japore`, `bhajo + rey == bhajorey`/`bhajore`, `sai + ram == sairam`) and spaceless 4-gram Jaccard fallback.
- **Human-verified `learnedWordEquivalences`**:
  `aum->om`, `prabo->prabu`, `sindo->sindu`, `johrastr->joroastr`, `hain->hai`, `jay->jai`, `esvar->isvar`, `baraso->barso`, `maulah->maul`, `kisore->kisor`, `apat->apad`, `hrday->hriday`, `candasekar->candrasekar`, `meri->mere` (gender variant for "my").
- **Explicit negative rule**: `shankara` != `sundara` (never conflate).
- **Lexicon mining**: Run `python3 tools/catalog-pipeline/auto_resolve_duplicates.py --source firestore --mine-word-pairs` to surface recurring borderline Indic pairs from remaining `MANUAL_REVIEW` items for user review.

---

## 5. CRITICAL NEXT REQUIREMENT — Indic Proximity in the Search Bar
**User requirement**: All Indic phonetic proximity checks and learned cross-script transliteration equivalences built for duplicate detection must also apply seamlessly when a user searches in the Web and Mobile search bars (e.g., querying `"gauri"`, `"gowri"`, `"paahi"`, `"pahi"`, `"bhajo rey"`, `"bhajorey"`, `"japore"`, `"japo rey"`, `"harey"`, `"merey"`, `"meri"`, `"aum"`, `"vittala"`, `"vitthala"`, `"krushna"` must find matching bhajans reliably).

### Current Implementation Gap
1. **Web Search** ([JamStudioClient.tsx](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/src/components/JamStudioClient.tsx#L533-L553)): `homeSearchResults` currently checks raw `.includes(q)` plus `canonicalizePhrase(q)` substring inclusion against `b.phoneticTokens` (`b.phoneticTokens.some((pt) => pt.includes(ct))`). It does **not** run `indicPhoneticSkeleton`, `indicPhraseSkeletonTokens`, compound-word gluing, fuzzy edit-distance (`normalizedWordSim`), `language`/`slugAliases` matching, or relevance ranking.
2. **Mobile Search** ([search-and-playback.ts](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/mobile/src/lib/search-and-playback.ts#L51-L98)): `filterBhajanIndexEntries` uses `canonicalizePhrase(q)` + `normalizedWordSim(ct, pt) >= 0.8`, which still lacks `indicPhoneticSkeleton`, `learnedWordEquivalences`, adjacent compound gluing/splitting (`bhajorey` <-> `bhajo rey`, `japore` <-> `japo rey`), `language`/`slugAliases` matching, and ranked result ordering.
3. **Index Tokens** ([index_builder.py](file:///Users/chax/.gemini/antigravity/scratch/bhajami/tools/catalog-pipeline/index_builder.py#L175) & [catalog-store.ts](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/src/lib/catalog-store.ts#L691-L711)): `phoneticTokens` stores up to `18` tokens from `canonicalizePhrase` rather than `indicPhoneticSkeleton` + glued compounds.

### Recommended Unified Solution
- Add a single shared search helper `searchBhajanIndexEntries(entries, query, options)` in `packages/shared` (exported from `@bhajami/shared`), reusing `indicPhoneticSkeleton`, `indicPhraseSkeletonTokens`, compound bigram gluing in both directions (`queryGlued -> entryTokens` and `entryGlued -> queryTokens`), fuzzy word similarity on skeleton tokens, and matching across `title`, `searchText`, `deity`, `language`, `ragaName`, and `slugAliases`, sorted by match tier (exact/prefix title > full Indic-skeleton token match > compound/fuzzy Indic match) instead of raw index order.
- Wire both Web ([JamStudioClient.tsx](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/src/components/JamStudioClient.tsx)) and Mobile ([search-and-playback.ts](file:///Users/chax/.gemini/antigravity/scratch/bhajami/apps/mobile/src/lib/search-and-playback.ts)) to use that shared function, optionally computing/caching per-entry skeleton sets once per catalog load (fast for `~3,418` entries) and/or enriching `phoneticTokens` in `index_builder.py`.
- Add golden TypeScript unit tests verifying spelling variants, `-ey`/`-a`/vowel-length folding, compound splits (`japore` <-> `japo rey`, `bhajorey` <-> `bhajo rey`), and learned equivalences (`meri` <-> `mere`, `aum` <-> `om`) in the search bar.

---

## 6. Immediate First Steps for Next Conversation
1. **Scan the remaining `104` Admin Queue entries**: Walk through `/admin/corrections` (or inspect live via dry-run + `--mine-word-pairs`), capture any new user rulings / word equivalences into [indic-phonetics.json](file:///Users/chax/.gemini/antigravity/scratch/bhajami/packages/shared/data/indic-phonetics.json) and [auto_resolve_duplicates.py](file:///Users/chax/.gemini/antigravity/scratch/bhajami/tools/catalog-pipeline/auto_resolve_duplicates.py), and re-run the auto-resolve sweep.
2. **Upgrade Web & Mobile Search Bars to full Indic Proximity**: Implement shared `searchBhajanIndexEntries` in `@bhajami/shared` with tests and wire Web + Mobile UIs.
3. **Continue Pre-Launch Polish & Packaging**: Address remaining missing lyrics (`172`), verify cross-language links and Indic search end-to-end on Web + Mobile, and finalize EAS / App Hosting production launch steps.

---

## 7. Key Verification & Workflow Commands
```bash
# Python pipeline & duplicate-resolver tests
python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'

# TypeScript + Python shared tests & Mobile typecheck
npm run test:phonetics && npm run test:recommendations && npm run test:phase1 && npm run test:phase5 && npm run test:mobile && npm run typecheck --prefix apps/mobile

# Non-destructive Web production build verification
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts

# Deploy Firestore rules
npx -y firebase-tools@latest deploy --only firestore:rules --project saibhajanverse

# Fast live cloud auto-resolve + index rebuild (~50s when no scheduled crawl is running)
gh workflow run daily-catalog-sync.yml -f skip_sairhythms=true -f run_duplicate_check=false -f run_auto_resolve_duplicates=true

# Mine doubtful Indic word pairs from remaining manual queue
python3 tools/catalog-pipeline/auto_resolve_duplicates.py --source firestore --dry-run --mine-word-pairs
```
