# Nightcore Creator

Turn a local track into a nightcore video with a background image, captions, and a visualizer. Your files stay in the browser.

**[Open Nightcore Creator](https://niljub.github.io/nightcoremaker/)**

## Run locally

Use Node.js 24 LTS (Node 20.19+ and Node 22.12+ are also supported).

```sh
npm install
npm run dev
```

Open the URL Vite prints, usually [http://localhost:5173](http://localhost:5173). Run `npm run build` for a production build or `npm test` for the unit checks.

## Usage

1. Choose an audio file such as an MP3 or WAV. Name it `Artist - Title.mp3` to fill both captions automatically, or edit the captions yourself.
2. Choose a background image. The 16:9 preview cover-fits it and adds bass-driven zoom, uppercase bracketed captions, a thin border, a heart, and a progress bar.
3. Choose **Bars**, **Circle**, or **Waveform**, then press **Play** to see it react to the music. Set speed from 1.00× to 1.50× (default 1.25×). The pitch rises with the speed. Use the volume slider to adjust playback and download volume.
4. Choose **Download WAV** to save the processed audio. At the default speed, a five-minute track becomes four minutes. The download is rendered offline, so you don't have to play the track first.
5. Choose **Export MP4** to save the video at 1920×1080 and 30 frames per second with the current settings. Watch the progress percentage or choose **Cancel** to stop. Export requires a browser with WebCodecs and H.264 encoding, such as a recent Chrome version. The app uses AAC audio when available and falls back to Opus; some players may not support Opus in MP4.

MP4 exports are limited to an estimated 512 MiB (about 8:44 of output). Use a shorter track or choose a higher speed if you hit the limit.
