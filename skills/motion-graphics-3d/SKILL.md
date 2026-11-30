---
name: motion-graphics-3d
description: Create narrated 3D motion graphics explainers in Orca Video Studio from a topic or brief. Use when the video needs actual 3D objects, camera movement, timed visual explanations, captions, and a rendered MP4.
---

# 3D motion graphics

Use Orca's automatic 3D generation for a short educational video. Give each shot a motion that explains the narration, such as a plug separating from its socket, a standby indicator fading, or layers separating to show how a system is assembled.

## Generate the video

- In Video Studio, create a project, enter the topic or brief, and choose **Production → Generate 3D video**.
- For a draft sent from General Chat, open its Production tab and use the same action. The project keeps the research brief and sources and archives the draft script and storyboard.
- From an Orca source checkout, run `pnpm exec tsx config/scripts/video-studio/generate-motion3d.mts --prompt "Explain why unplugging unused devices matters, in Indonesian" --seconds 45`. The command prints the project and MP4 paths. Pass `--output <directory>` to choose the parent directory for the new project.
- The execution host needs HyperFrames, Chrome, FFmpeg, FFprobe, and the `edge-tts` command on its PATH. Supply `ZROUTER_API_KEY` on that host for the default `gpt-6-luna` planner. An OpenAI-compatible endpoint, model ID, and API-key environment variable can be selected by the host's `ORCA_VIDEO_STUDIO_CHAT_ENDPOINT`, `ORCA_VIDEO_STUDIO_CHAT_MODEL`, and `ORCA_VIDEO_STUDIO_CHAT_KEY_ENV` settings. The model receives the brief, and Edge speech receives the narration.

The pipeline produces an idea, script, storyboard, synthesized audio, animated Three.js scenes, burned-in captions, and an MP4. Indonesian and English narration are supported. The requested length guides the script, while actual speech fixes the scene timings.

`production-plan.json` records the engine, frame range, and media paths for each scene.

## Use OpenMotion and Remotion

- A compatible OpenMotion JSON preset includes `"orcaMotion3d": {"cameraSweepDegrees": 35, "motionSpeed": 1.25}`. Import one package in **Style & Motion**, then select the preset on a newly initialized project or an eligible research draft. Keep the source folder limited to files in the package inventory and its manifest. Orca verifies those bytes and applies the validated numbers to Three.js. The package's scripts stay outside the generated composition.
- With Remotion configured on the rendering host, comparison scenes use Remotion-generated visual clips. HyperFrames assembles those clips with the Three.js scenes, captions, and narration at the same frame positions. Without that runtime, HyperFrames renders the comparison scenes too.
- To provision the optional worker, install `@remotion/cli@4.0.548`, `remotion@4.0.548`, `react`, and `react-dom` under a dedicated directory using `npm install --prefix <directory>`. Set `ORCA_REMOTION_RUNTIME` to that directory's absolute path and `ORCA_REMOTION_CHROME` to an installed Chrome executable's absolute path before starting the host. See [Remotion licensing](https://www.remotion.dev/docs/license).

## Inspect the result

Use the rendered MP4 and its QC report. Compare two frames from the same scene to confirm that the object or camera moves as intended, and check that text and narration describe the same action. Keep the source project when the user wants to edit or render it again.

The runnable template lives in `src/main/video-studio/generation`. The planner selects trusted visual IDs for a plug, television, iron, fridge, orbit, comparison bars, or layers. For subjects that need custom objects or choreography, author those assets explicitly and verify the frame at each visual beat.
