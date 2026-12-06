---
name: motion-graphics-3d
description: Create narrated 3D motion graphics explainers in Orca Video Studio from a topic or brief. Use when the video needs actual 3D objects, camera movement, timed visual explanations, captions, and a rendered MP4.
---

# 3D motion graphics

Use Orca's automatic 3D generation for a short educational video. Always pair with the `cari-tahu-hook-analogy` skill: open with a varied `"Kenapa..."` / `"Mengapa..."` / `"Bagaimana..."` curiosity hook + `"Mari kita cari tahu!"` slogan, ground the explanation in a concrete everyday physical analogy, target >1-minute depth (`65–95s`, `10–14` micro-beats), and use the original Midnight Lab HUD visual template (`midnight-lab`, `overlayStyle: "lab-hud"`). Give each shot a motion that explains the narration, such as a plug separating from its socket, a standby indicator fading, or layers separating to show how a system is assembled.

## Pipeline stages

Reference analysis (optional), topic discovery and scoring (`topic-scout`, `idea-scorer`, `topic-history.json`, `references/topic.json`), layered web research with a claim ledger (`references/claims.json`), physical analogy design (`generate_analogy`, `references/analogy.json`), beat-structured script writing and critic gate (`generate_script`, `references/beats.json`), director framing and fact-check (`generate_idea`), procedural 3D assets, narration with provider fallback and cache, motion and editing, composition build, HyperFrames check, draft render, creative review, human approval, and final render. Each stage writes `stages/NN-name.json` and `stages/stage-manifest.json` so interrupted runs can be resumed without redoing completed stages.

## Configure the host

- **Chat models**: configure `ZROUTER_API_KEY` or `ORCA_VIDEO_STUDIO_CHAT_ENDPOINT`, `ORCA_VIDEO_STUDIO_CHAT_MODEL`, and `ORCA_VIDEO_STUDIO_CHAT_KEY_ENV`. For per-role models (including `topic-scout`, `idea-scorer`, `analogy-designer`, `script-writer`, and `script-critic`), retries, and animator concurrency, add `models.json` in the project directory or set `ORCA_VIDEO_STUDIO_MODELS_CONFIG`. Call metrics are logged to `metrics/llm-calls.jsonl`.
- **Topics & history**: customize auto-mode channel themes via `channel-themes.json` or `ORCA_VIDEO_STUDIO_CHANNEL_THEMES` (`|`-separated). Used and failed topics are deduplicated in `topic-history.json` (or `ORCA_VIDEO_STUDIO_TOPIC_HISTORY`), and unused passing runner-up topics are saved to `topic-queue.json` (or `ORCA_VIDEO_STUDIO_TOPIC_QUEUE`).
- **Audio & subtitles**: place CC0/licensed tracks in `library/music/` (named by mood: `curious`, `playful`, `dramatic`, `calm`, `upbeat`, `neutral`) and sound cues in `library/sfx/` (`click`, `slide`, `whoosh`, `pop`, `snap`, `chime`) with a `LICENSE` file. Orca builds separate stems (`assets/audio/stems/narration.wav`, `music.wav`, `sfx.wav`, `master.wav`), applies FFmpeg `sidechaincompress` ducking and `-14 LUFS` `loudnorm`, and renders word-highlighted captions with emphasis keywords inside the 9:16 lower-third safe zone.
- **Narration**: set `ORCA_VIDEO_STUDIO_TTS_CHAIN` (for example `gemini,edge,kokoro`) or add `tts.config.json` in the project directory. Gemini needs `GEMINI_API_KEY` and, for word timing, `ORCA_VIDEO_STUDIO_WHISPER_MODEL` as an absolute path to the Whisper model file. Daily 429 quota limits reset at Pacific midnight and automatically fall back to the next provider in the chain. Set `ORCA_VIDEO_STUDIO_GEMINI_SELECTIVE=hook-and-payoff` to reserve Gemini for opening and closing shots.
- **Search**: configure `TAVILY_API_KEY`, `BRAVE_API_KEY`, or `EXA_API_KEY` (or save keys in Orca General Chat search settings). DuckDuckGo and an optional `ORCA_VIDEO_STUDIO_SEARXNG_URL` serve as fallbacks.
- **Visual style & asset library**: set `ORCA_VIDEO_STUDIO_RENDER_MODE=toon` (or pick a toon/flat Style Profile) for 3-band cel shading with outlines. Lighting presets (`studio-warm`, `cool-blue`, `neon-night`, `soft-pastel`, `editorial-paper`) and Style Profile palette tokens feed directly into Three.js, while post-processing stays off in draft mode. Editorial technical explainers also support architectural paper grids (`world.grid`), translucent X-ray casings (`material.wireframeEdges`), deterministic 3D particle/flow streams (`flowStreams`), 3D-anchored leader-line labels (`callouts`), floating animated metric cards (`dataCards`), and compact black-pill yellow-word subtitles (`overlayStyle: "editorial"`). Built-in procedural library assets (`mascot`, `table`, `cup`, `ball`, `lamp`) and custom `library/*.json` recipes (such as `library/mascot.json`) are reused automatically by ID.

## Generate the video

- In Orca, open **Video Studio** and click **Auto Generate Video**. Orca automatically creates a `9:16` `75s` `30fps` project, injects the permanent `cari-tahu-hook-analogy` skill into every production stage, selects the first Video Producer bot (or configured host model) and automatic TTS fallback chain (`gemini -> edge -> kokoro`), applies the original **Midnight Lab HUD** visual template (`overlayStyle: "lab-hud"`, `lightingPreset: "midnight-lab"`), masters audio to `-14 LUFS`, runs HyperFrames Chromium verification, and renders the final `delivery` MP4 straight to the embedded player.
- From a source checkout, run:
  `pnpm exec tsx config/scripts/video-studio/generate-motion3d.mts (--prompt "<brief>" | --topic-from-queue <queue.json>) --seconds 75 [--output <directory>] [--resume <dir>] [--from-stage <stage>] [--profile draft|final]`
- Export publish metadata (title, description with source citations, tags, human-approval flag) with:
  `pnpm exec tsx config/scripts/video-studio/export-publish-metadata.mts --project <projectDir>`
- The host needs HyperFrames, Chrome, FFmpeg, FFprobe, and at least one TTS provider (`edge-tts`, Gemini + `whisper-cli`, or Kokoro). Indonesian and English are supported.

`production-plan.json` records the engine, frame range, and media paths for each scene.

## Use OpenMotion and Remotion

- A compatible OpenMotion JSON preset includes `"orcaMotion3d": {"cameraSweepDegrees": 35, "motionSpeed": 1.25}`. Import one package in **Style & Motion**, then select the preset on a newly initialized project or an eligible research draft. Keep the source folder limited to files in the package inventory and its manifest. Orca verifies those bytes and applies the validated numbers to Three.js. The package's scripts stay outside the generated composition.
- With Remotion configured on the rendering host, comparison scenes use Remotion-generated visual clips. HyperFrames assembles those clips with the Three.js scenes, captions, and narration at the same frame positions. Without that runtime, HyperFrames renders the comparison scenes too.
- To provision the optional worker, install `@remotion/cli@4.0.548`, `remotion@4.0.548`, `react`, and `react-dom` under a dedicated directory using `npm install --prefix <directory>`. Set `ORCA_REMOTION_RUNTIME` to that directory's absolute path and `ORCA_REMOTION_CHROME` to an installed Chrome executable's absolute path before starting the host. See [Remotion licensing](https://www.remotion.dev/docs/license).

## Inspect the result

- With the host's `ORCA_VIDEO_STUDIO_VISION_MODEL` configured, you can opt in to send sampled draft frames and scene context to the displayed provider. Creative QA scores four rubric dimensions (action legibility, subject clarity, subtitle contrast, beat alignment), logs findings to `metrics/qa-findings.jsonl`, runs up to 2 automatic revision rounds with re-scoring, and feeds recurring findings back into future animator prompts.
- Without consent or a passing review, inspect the script score, QA rubric score, findings, and draft preview, then use **Approve and render final**. If the composition changes, render a new draft before approving it.
- Compare draft and final frames on the first videos, especially on Windows where WebGL rendering can differ slightly from Linux. Compare frames within a scene so the relevant object changes position, pose, or shape to explain the narration rather than only rotating the camera.
