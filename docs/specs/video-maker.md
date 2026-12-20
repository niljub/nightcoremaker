# Video maker

Status: agreed 2026-12-20. **Part 1 is done** (built and reviewed 2026-12-20, not yet committed). Part 2 (MP4 export and GitHub Pages) is specified below and next to build.

Part 1 still needs by-hand checks: other browsers, listening by ear, sync on real hardware.

## Goal

Make nightcore videos in the browser, like the owner's reference screenshot: a sped-up track over a background image with artist and title, and a visualizer. The current app only plays audio through Tone.js, and its download button does not produce a file.

## Part 1: audio and live preview

### What will change

- Upgrade to Svelte 5, SvelteKit 2 and current Vite. Remove the broken `ffmpeg` dependency and `src/lib/index.js`.
- **Audio:** one rate slider, 1.0–1.5, default 1.25. Pitch moves with speed (resampling, classic nightcore), not independent pitch shifting. Volume control.
- **Download WAV** works. The audio is rendered offline with an `OfflineAudioContext`, not recorded in real time.
- **Inputs:** audio file, background image, artist and title text. Artist and title are filled in from the file name.
- **16:9 canvas preview** that plays with the audio and shows:
  - the background image, cover-fit, with a subtle zoom or shake on the bass
  - artist and title at the bottom left, bold uppercase, with the white bracket frame from the screenshot
  - a thin border and a heart at the bottom right
  - a progress bar
  - a visualizer, style chosen by the user: bars, circle or waveform
- The renderer draws each frame from (audio buffer, time), not from live playback state, so Part 2 can reuse it for exact, faster-than-real-time export.

### Done when

- `npm run build` passes.
- In `npm run dev`, loading an mp3 and an image shows the preview with all the elements above, and the visualizer reacts to the music.
- The downloaded WAV is about 1.25× shorter than the source (at the default rate) and plays at a higher pitch.
- `ffmpeg` is gone from `package.json` and `src/lib/index.js` is deleted.

### Proof

    npm install
    npm run build
    npm run dev

Then check the preview and the WAV by hand in the browser.

## Part 2: MP4 export and GitHub Pages

Requested by the owner 2026-12-20: "build part 2 deploy to github pages".

### What will change

- **Export MP4 button.** Renders the video in the browser, faster than real time, with WebCodecs and a maintained MP4 muxer library (for example mediabunny).
  - Video: `VideoEncoder`, H.264, 1920×1080 at 30 fps.
  - Audio: `AudioEncoder`, AAC; fall back to Opus if AAC encoding isn't supported.
  - Frames come from `renderFrame`/`paintFrame` in `src/lib/frames.js`, drawn on an `OffscreenCanvas` or a hidden canvas.
  - Audio is the already rendered sped-up buffer with volume applied, the same one used for playback and the WAV.
- **Progress and cancel.** A progress indicator with a percentage and a Cancel button. The UI stays responsive during export. Encoder backpressure is respected (`encodeQueueSize`).
- **Unsupported browsers.** A clear message if the browser lacks WebCodecs or H.264 encoding.
- **Caption cache.** Cache the fitted caption (font size and truncated text) by text, so long titles don't slow every frame. This closes the open item from Part 1.
- **GitHub Pages deploy.**
  - Switch to `@sveltejs/adapter-static` with the base path `/nightcoremaker` (from `paths.base`, configurable for dev). One prerendered page.
  - A GitHub Actions workflow builds on Node 24 and deploys on push to `main`.
  - Repository `niljub/nightcoremaker`; site URL https://niljub.github.io/nightcoremaker/.

### Done when

- `npm run build` and `npm test` pass on Node 24.
- Exporting a short track in Chrome gives an MP4 that plays with picture and sound, has the right length (audio length / rate), and has frames that match the preview.
- Part 1 and Part 2 are committed and pushed to `main`, the Actions run succeeds, and the Pages URL serves the working app.

### Proof

    npm run build        # under Node 24
    npm test             # under Node 24
    npm run dev          # export a short track in Chrome, play the MP4, compare with the preview

Then check the Actions run on `main` and open https://niljub.github.io/nightcoremaker/.

### Out of scope for Part 2

- Changes to resampling quality.
- Other resolutions or frame rates.

## Not included

- Server-side rendering or ffmpeg.
- Pitch control separate from speed.
- Anything beyond the elements listed above.
- Committing or pushing in this repo is done by the builder for Part 2, not by the spec writer. Part 1 and Part 2 are committed together.
