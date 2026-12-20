# Video maker

Status: agreed 2026-12-20. **Parts 1 and 2 are done**: built, reviewed, committed to `main` and deployed to https://niljub.github.io/nightcoremaker/ (commits `8e3324e`, `c55f899`, `1500738`). **Part 3 is done and reviewed**, committed to `main` (`a582282`, `664b88c`) and **deployed** to https://niljub.github.io/nightcoremaker/. **Part 4 built, not yet reviewed**.

Limit: MP4 export is held in memory and refused above an estimated 512 MiB, about 8:44 of output. The app can't trim, so a longer track needs a shorter file or a higher speed.

Still to check by hand: other browsers, listening by ear, sync on real hardware, a real export played back, the manual `workflow_dispatch` run.

## Goal

Make nightcore videos in the browser, like the owner's reference screenshot: a sped-up track over a background image with artist and title, and a visualizer. The current app only plays audio through Tone.js, and its download button does not produce a file.

## Part 1: audio and live preview

### What will change

- Upgrade to Svelte 5, SvelteKit 2 and current Vite. Remove the broken `ffmpeg` dependency and `src/lib/index.js`.
- **Audio:** one rate slider, 1.0–1.5, default 1.25. Pitch moves with speed (resampling, classic nightcore), not independent pitch shifting. *(Superseded by Part 3: speed and pitch are now independent.)* Volume control.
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

## Part 3: independent pitch and interface redesign

Requested by the owner 2026-12-20. This reverses the Part 1 decision "pitch follows speed": speed and pitch are now independent. The redesign covers the app interface only; the rendered video does not change.

### What will change

- **Audio: two independent controls.**
  - **Speed** (tempo), current range 1.0–1.5.
  - **Pitch** in semitones, about −12 to +12, in fine steps.
  - Changing speed must not change pitch, and changing pitch must not change speed.
  - Use a small, maintained time-stretch and pitch-shift library that runs in the browser (for example a SoundTouch-based one). No server.
  - Preview, WAV and MP4 all use the same rendered buffer.
  - A "Classic nightcore" button or link sets pitch to 12·log2(speed), so the old sound is one click away. It is the default: speed 1.25, pitch ≈ +3.86.
  - Re-render without blocking the UI when a slider moves (debounced).
- **Interface redesign, anime/nightcore vibe.**
  - Neon and pastel accents, soft glow; playful but clean and readable.
  - A large preview, with controls grouped as Media, Audio, Visualizer, Text and Export.
  - Polished custom sliders and buttons.
  - Works on desktop and phone, with visible keyboard focus and enough contrast.
  - No heavy UI framework.
  - The rendered video (`renderFrame`/`paintFrame` output) does not change.

### Done when

- `npm run build` and `npm test` pass on Node 24.
- Unit tests show that speed changes length without changing pitch, and pitch changes pitch without changing length (for example a sine's frequency and duration within tolerance).
- Headless Chrome screenshots of the new UI exist at desktop and phone width.
- A short MP4 export still gives H.264 video plus audio, with duration ≈ audio length / speed.
- README is updated.

### Proof

    npx -y node@24 node_modules/vite/bin/vite.js build
    npx -y node@24 --test

Then screenshots at desktop and phone width, and a short MP4 export checked with `ffprobe`.

### Out of scope for Part 3

- No push or deploy until the owner says so.
- The existing export limit (512 MiB, about 8:44 of output) and the video look stay unchanged.
- Other resolutions or frame rates.

## Part 4: site overhaul

Status: Part 4 built, not yet reviewed. Requested by the owner 2026-12-21, who looked at https://de.nightcore.studio/ as inspiration. It should feel as concise as a real website, but not be a copy of it.

### Decisions (owner, 2026-12-21)

- Keep our dark purple and pink palette, toned down: less glow, tighter spacing, one consistent type scale.
- Drop-first flow: accepted.
- Mascot: an original inline SVG chibi girl with headphones, in our palette, drawn by the builder (image generation was denied). No copying of the other site's artwork.
- Deploy is approved after review.

### What will change

- **Top bar.** Slim: mascot logo, name, GitHub link.
- **Hero.** Short: mascot, headline, tagline.
- **Before a song is loaded.** The hero plus a big drop zone, and nothing else.
- **After a song is loaded.** The studio opens: the large preview and one compact side panel with three sections.
  - **Sound:** speed, pitch, Classic nightcore, volume.
  - **Look:** background, visualizer, artist, title.
  - **Export:** the WAV and MP4 buttons.
- **Footer.** Credits, and the MPL-2.0 and source notice.
- **Phone.** The layout stacks.

### Done when

- `npm run build` and the 9 tests pass on Node 24.
- Keyboard use and labels work: the drop zone, the controls and the panel are reachable, labelled and show visible focus.
- Headless Chrome screenshots exist at desktop and phone width, both before and after loading a song.

### Proof

    npx -y node@24 node_modules/vite/bin/vite.js build
    npx -y node@24 --test

Then the four screenshots (desktop and phone, each before and after loading a song).

### Out of scope for Part 4

- The rendered video (`frames.js`, `video.js`), the audio processing and the 512 MiB export limit stay unchanged.
- Copying the other site's artwork or layout.

## Not included

- Server-side rendering or ffmpeg.
- Anything beyond the elements listed above.
- Committing or pushing in this repo is done by the builder, not by the spec writer.
