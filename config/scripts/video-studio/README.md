# Video Studio render and repair commands

In Video Studio, open **Production** on an empty project and choose **Write an idea** or **Find an idea with AI**. **Auto Generate Video** researches public sources, plans the scenes, creates narration, and renders an MP4. Source links and notes are saved in the project.

The model menu lists the host's default `ORCA_VIDEO_STUDIO_CHAT_MODEL` and any additional model IDs in the comma-separated `ORCA_VIDEO_STUDIO_CHAT_MODELS` variable. Model choices share the host's `ORCA_VIDEO_STUDIO_CHAT_ENDPOINT` and configured API key. The default configuration uses ZRouter and `gpt-6-luna`.

`pnpm video-studio:benchmark` renders the built-in fixtures and reports render time and QC findings. Use `--fixture` to select a fixture and `--repeats` to repeat it.

`pnpm video-studio:repair --plan=repair-plan.json` runs a baseline draft, asks the configured models in order for a structured storyboard edit, and stops at the first measured improvement. `--benchmark` compares the configured models against the same baseline and prompt, within the plan's budget and attempt limits. Both commands use HyperFrames, Chrome, FFmpeg, and FFprobe on the machine running the command.

Create a plan next to the project or use an absolute `projectDir`. Replace the sample model IDs with IDs that your endpoint serves.

```json
{
  "projectDir": "./my-video-project",
  "project": {
    "title": "Product overview",
    "aspectRatio": "9:16",
    "durationSeconds": 8,
    "fps": 30
  },
  "targets": ["static_segment"],
  "sample": { "startSeconds": 0, "endSeconds": 8 },
  "models": [
    {
      "id": "primary-model",
      "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
      "inputUsdPerMillion": 0,
      "outputUsdPerMillion": 0,
      "tokenLimitParameter": "max_tokens"
    },
    {
      "id": "fallback-model",
      "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
      "inputUsdPerMillion": 0,
      "outputUsdPerMillion": 0,
      "tokenLimitParameter": "max_tokens"
    }
  ],
  "maxAttempts": 2,
  "attemptsPerModel": 1,
  "maxOutputTokens": 512,
  "budgetUsd": 0
}
```

The endpoint must support text-only Chat Completions and report prompt and completion token usage. HTTPS endpoints can read a bearer token from a named environment variable via `apiKeyEnv`. The plan supplies the per-million-token rates for each model. The runner reserves an estimated amount before a request, accounts for reported usage, and keeps the reservation if usage is unavailable. The budget applies to this run and its configured rates. Provider billing limits apply separately.

The runner sends structured scene and QC metadata to the configured endpoint. It validates each returned edit before rebuilding it in a separate project directory. The edits can adjust unlocked scenes, supported motion, transitions, and existing audio levels. Assets, locked content, and the total storyboard duration are preserved.

The report and candidate projects are written under a new folder in the OS temporary directory, or under the directory given by `--output`. Attempt receipts track reservations and accounted usage. An improved candidate has fewer findings for the selected QC codes, with other finding counts and available audio preserved. The report includes draft MP4 paths, attempt durations, reported tokens, and estimated cost per improvement. Use the candidate storyboard and draft MP4 to inspect the proposed repair.
