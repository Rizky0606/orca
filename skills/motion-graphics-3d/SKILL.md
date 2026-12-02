---
name: motion-graphics-3d
description: Create narrated 3D motion graphics explainers in Orca Video Studio from a topic or brief. Use when the video needs actual 3D objects, camera movement, timed visual explanations, captions, and a rendered MP4.
---

# 3D motion graphics

Use Orca's automatic 3D generation for a short educational video. Give each shot a motion that explains the narration, such as a plug separating from its socket, a standby indicator fading, or layers separating to show how a system is assembled.

## Generate the video

- In Orca, create a **Video Producer** bot from the built-in template. In Video Studio, enter a brief, choose the bot under **Production**, and click **Generate 3D video**.
- For a draft sent from General Chat, open its Production tab and use the same action. The project keeps the research brief and sources and archives the draft script and storyboard.
- From a source checkout, run `pnpm exec tsx config/scripts/video-studio/generate-motion3d.mts --prompt "Explain how removable adhesive works, in Indonesian" --seconds 45`. This standalone command uses the host's chat model and renders a review draft. Pass `--output <directory>` to choose where it writes the project.
- The host needs HyperFrames, Chrome, FFmpeg, FFprobe, and `edge-tts`. For the standalone command, configure `ZROUTER_API_KEY` or the alternate `ORCA_VIDEO_STUDIO_CHAT_ENDPOINT`, `ORCA_VIDEO_STUDIO_CHAT_MODEL`, and `ORCA_VIDEO_STUDIO_CHAT_KEY_ENV`. Edge speech receives the narration text.

The producer researches the topic and checks source claims, directs the storyboard, creates editable procedural 3D assets, and choreographs them to the narration. Speech timing drives the bottom-centered captions. Indonesian and English are supported.

`production-plan.json` records the engine, frame range, and media paths for each scene.

## Use OpenMotion and Remotion

- A compatible OpenMotion JSON preset includes `"orcaMotion3d": {"cameraSweepDegrees": 35, "motionSpeed": 1.25}`. Import one package in **Style & Motion**, then select the preset on a newly initialized project or an eligible research draft. Keep the source folder limited to files in the package inventory and its manifest. Orca verifies those bytes and applies the validated numbers to Three.js. The package's scripts stay outside the generated composition.
- With Remotion configured on the rendering host, comparison scenes use Remotion-generated visual clips. HyperFrames assembles those clips with the Three.js scenes, captions, and narration at the same frame positions. Without that runtime, HyperFrames renders the comparison scenes too.
- To provision the optional worker, install `@remotion/cli@4.0.548`, `remotion@4.0.548`, `react`, and `react-dom` under a dedicated directory using `npm install --prefix <directory>`. Set `ORCA_REMOTION_RUNTIME` to that directory's absolute path and `ORCA_REMOTION_CHROME` to an installed Chrome executable's absolute path before starting the host. See [Remotion licensing](https://www.remotion.dev/docs/license).

## Inspect the result

- With the host's `ORCA_VIDEO_STUDIO_VISION_MODEL` configured, you can opt in to send sampled draft frames and scene context to the displayed provider. A passing review can trigger the final render; actionable findings allow one animation revision and another draft review.
- Without consent or a passing review, watch the draft, then use **Approve and render final**. If the composition changes, render a new draft before approving it.
- Compare frames within a scene: the relevant object should change position, pose, or shape in a way that explains the narration, rather than just rotating the camera. Keep the source project to edit the generated assets or composition.
