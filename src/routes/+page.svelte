<script>
	import { onMount, tick } from 'svelte';
	import { encodeWav, renderAudio } from '$lib/audio.js';
	import { paintFrame, renderFrame } from '$lib/frames.js';

	const DEFAULT_RATE = 1.25;
	const classicPitch = (speed) => 12 * Math.log2(speed);
	const DEFAULT_PITCH = classicPitch(DEFAULT_RATE);
	let canvas = $state();
	let audio = $state(null);
	let image = $state(null);
	let artist = $state('');
	let title = $state('');
	let rate = $state(DEFAULT_RATE);
	let pitch = $state(DEFAULT_PITCH);
	let volume = $state(100);
	let style = $state('bars');
	let preparing = $state(false);
	let playing = $state(false);
	let audioError = $state('');
	let imageError = $state('');
	let exportError = $state('');
	let exportProgress = $state(null);
	let studioOpen = $state(false);
	let dragging = $state(false);
	let audioInput;
	let dropButton = $state();
	let studioHeading = $state();

	let exportController;
	let context;
	let gain;
	let source;
	let decodedAudio;
	let renderedRate = DEFAULT_RATE;
	let renderedPitch = DEFAULT_PITCH;
	let renderTimer;
	let audioRender;
	let position = 0;
	let startedAt = 0;
	let audioRequest = 0;
	let imageRequest = 0;
	let fileStem = $state('');

	function audioContext() {
		if (!context) {
			context = new AudioContext();
			gain = context.createGain();
			gain.gain.value = volume / 100;
			gain.connect(context.destination);
		}
		return context;
	}

	function currentTime() {
		return source ? position + context.currentTime - startedAt : position;
	}

	function stopPlayback() {
		if (!source) return;
		position = Math.min(audio.duration, currentTime());
		source.onended = null;
		source.stop();
		source.disconnect();
		source = null;
		playing = false;
	}

	function startPlayback() {
		if (position >= audio.duration) position = 0;
		const node = context.createBufferSource();
		node.buffer = audio;
		node.connect(gain);
		node.onended = () => {
			node.disconnect();
			source = null;
			position = audio.duration;
			playing = false;
		};
		startedAt = context.currentTime;
		node.start(startedAt, position);
		source = node;
		playing = true;
	}

	async function togglePlayback() {
		if (source) {
			stopPlayback();
			return;
		}
		const selectedAudio = audio;
		audioError = '';
		try {
			await context.resume();
			if (selectedAudio === audio && !preparing && !source) startPlayback();
		} catch {
			if (selectedAudio === audio) audioError = 'Could not start audio playback.';
		}
	}

	function queueAudioRender() {
		if (!decodedAudio) return;
		clearTimeout(renderTimer);
		audioRender?.abort();
		preparing = !audio || rate !== renderedRate || pitch !== renderedPitch;
		audioError = '';
		if (preparing) renderTimer = setTimeout(prepareAudio, 160);
	}

	async function prepareAudio() {
		const controller = new AbortController();
		audioRender = controller;
		const speed = rate;
		const semitones = pitch;
		preparing = true;
		try {
			const rendered = await renderAudio(decodedAudio, speed, semitones, controller.signal);
			controller.signal.throwIfAborted();
			const resume = Boolean(source);
			const nextPosition = currentTime() * renderedRate / speed;
			stopPlayback();
			audio = rendered;
			renderedRate = speed;
			renderedPitch = semitones;
			position = Math.min(rendered.duration, nextPosition);
			if (resume) startPlayback();
		} catch {
			if (controller.signal.aborted) return;
			if (audio) {
				rate = renderedRate;
				pitch = renderedPitch;
			}
			audioError = 'Could not prepare this audio. Try a supported file such as MP3 or WAV.';
		} finally {
			if (audioRender === controller) {
				audioRender = null;
				if (!controller.signal.aborted) preparing = false;
			}
		}
	}

	async function decodeAudio(file) {
		const ctx = audioContext();
		const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
		if (decoded.numberOfChannels <= 2) return decoded;

		// Keep Web Audio's speaker downmix for surround inputs before passing stereo to SoundTouch.
		const stereo = new OfflineAudioContext(2, decoded.length, decoded.sampleRate);
		const node = stereo.createBufferSource();
		node.buffer = decoded;
		node.connect(stereo.destination);
		node.start();
		return stereo.startRendering();
	}

	function chooseAudio(event) {
		const input = event.currentTarget;
		const file = input.files[0];
		input.value = '';
		loadAudio(file);
	}

	function dragAudio(event) {
		if (!event.dataTransfer.types.includes('Files') || event.target.matches?.('input[type="file"]')) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
		dragging = event.composedPath().includes(dropButton);
	}

	function dropAudio(event) {
		if (!event.dataTransfer.types.includes('Files') || event.target.matches?.('input[type="file"]')) return;
		event.preventDefault();
		dragging = false;
		const file = event.dataTransfer.files[0];
		if (!file) return;
		if (file.type && !file.type.startsWith('audio/')) {
			audioError = 'Drop an audio file such as MP3 or WAV.';
			return;
		}
		loadAudio(file);
	}

	async function loadAudio(file) {
		if (!file) return;
		const request = ++audioRequest;
		clearTimeout(renderTimer);
		audioRender?.abort();
		stopPlayback();
		position = 0;
		audio = null;
		decodedAudio = null;
		preparing = true;
		audioError = '';
		fileStem = file.name.replace(/\.[^.]+$/, '');
		const separator = fileStem.indexOf(' - ');
		artist = separator === -1 ? '' : fileStem.slice(0, separator).trim();
		title = separator === -1 ? fileStem : fileStem.slice(separator + 3).trim();
		try {
			const decoded = await decodeAudio(file);
			if (request !== audioRequest) return;
			decodedAudio = decoded;
			await prepareAudio();
			if (request === audioRequest && audio && !studioOpen) {
				const moveFocus = document.activeElement === dropButton;
				studioOpen = true;
				await tick();
				if (moveFocus && document.activeElement === document.body) studioHeading?.focus();
			}
		} catch {
			if (request !== audioRequest) return;
			preparing = false;
			audioError = 'Could not open this audio. Try a supported file such as MP3 or WAV.';
		}
	}

	async function loadImage(event) {
		const file = event.currentTarget.files[0];
		if (!file) return;
		const request = ++imageRequest;
		const url = URL.createObjectURL(file);
		imageError = '';
		try {
			const next = new Image();
			next.src = url;
			await next.decode();
			const bitmap = await createImageBitmap(next);
			if (request === imageRequest) {
				image?.close();
				image = bitmap;
			} else {
				bitmap.close();
			}
		} catch {
			if (request === imageRequest) imageError = 'Could not open this background image.';
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	function downloadWav() {
		audioError = '';
		try {
			const bytes = encodeWav(audio, volume / 100);
			download(new Blob([bytes], { type: 'audio/wav' }), fileStem, 'wav');
		} catch {
			audioError = 'Could not create the WAV download.';
		}
	}

	function download(blob, stem, extension) {
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `${stem || 'track'} - Nightcore.${extension}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	async function downloadMp4() {
		const buffer = audio;
		const settings = { artist, title, style };
		const stem = fileStem;
		const level = volume / 100;
		const controller = new AbortController();
		exportController = controller;
		exportError = '';
		exportProgress = 0;
		try {
			settings.image = image ? await createImageBitmap(image) : null;
			const { exportMp4 } = await import('$lib/video.js');
			controller.signal.throwIfAborted();
			const blob = await exportMp4(buffer, settings, level, controller.signal, (progress) => {
				exportProgress = progress;
			});
			download(blob, stem, 'mp4');
		} catch (error) {
			if (!controller.signal.aborted) {
				exportError = `Could not export MP4. ${error.message}`;
			}
		} finally {
			settings.image?.close();
			exportProgress = null;
			exportController = null;
		}
	}

	$effect(() => {
		const ctx = canvas?.getContext('2d');
		if (!ctx) return;
		const buffer = audio;
		const settings = { image, artist, title, style };
		const animate = playing;
		let frame;
		function draw() {
			const latency = animate ? (context.outputLatency ?? context.baseLatency ?? 0) : 0;
			const time = Math.max(position, currentTime() - latency);
			paintFrame(ctx, renderFrame(buffer, time, settings));
			if (animate) frame = requestAnimationFrame(draw);
		}
		draw();
		return () => {
			if (frame !== undefined) cancelAnimationFrame(frame);
		};
	});

	onMount(() => () => {
		exportController?.abort();
		clearTimeout(renderTimer);
		audioRender?.abort();
		audioRequest++;
		imageRequest++;
		stopPlayback();
		image?.close();
		context?.close();
	});
</script>

<svelte:head>
	<title>Nightcore Creator</title>
	<meta name="description" content="Turn a local track into a nightcore remix and make a video for it, right in your browser." />
</svelte:head>

<svelte:window ondragover={dragAudio} ondrop={dropAudio} />

{#snippet mascot(size)}
	<svg width={size} height={size} viewBox="0 0 128 128" aria-hidden="true" fill="none">
		<circle cx="64" cy="64" r="61" fill="#281e35" stroke="#483652" stroke-width="2" />
		<path d="M22 36v12m-6-6h12m75 34v10m-5-5h10" stroke="#e6aacb" stroke-width="2" stroke-linecap="round" />
		<circle cx="102" cy="32" r="2" fill="#c6a9ec" />
		<path d="M35 104c3-13 12-19 29-19s26 6 29 19c-15 18-43 18-58 0Z" fill="#9d77c1" stroke="#1b1325" stroke-width="3" />
		<path d="M51 88v5l13 9 13-9v-5" fill="#e2a2c6" stroke="#1b1325" stroke-width="3" stroke-linejoin="round" />
		<path d="M34 59c0-22 12-39 30-39 21 0 33 16 33 43 0 16 1 24 6 31-9 5-24 2-31-5H53c-7 7-21 10-29 5 5-7 10-20 10-35Z" fill="#ae80ca" stroke="#1b1325" stroke-width="3" stroke-linejoin="round" />
		<path d="M40 57c0-15 10-25 24-25 15 0 25 10 25 25v10c0 15-12 25-25 25S40 82 40 67Z" fill="#ffe1df" stroke="#1b1325" stroke-width="3" />
		<path d="M36 60c0-22 12-34 28-34 17 0 29 13 29 35-11-3-21-9-26-19-6 10-17 17-31 18Z" fill="#c897db" stroke="#1b1325" stroke-width="3" stroke-linejoin="round" />
		<path d="m48 48 9-6m25 6 4 5" stroke="#f4b9db" stroke-width="2.5" stroke-linecap="round" />
		<path d="M34 58v-7a30 30 0 0 1 60 0v7" stroke="#1b1325" stroke-width="9" stroke-linecap="round" />
		<path d="M34 58v-7a30 30 0 0 1 60 0v7" stroke="#f2a6ca" stroke-width="4" stroke-linecap="round" />
		<rect x="29" y="55" width="13" height="23" rx="6.5" fill="#e9a1cc" stroke="#1b1325" stroke-width="3" />
		<rect x="87" y="55" width="13" height="23" rx="6.5" fill="#e9a1cc" stroke="#1b1325" stroke-width="3" />
		<path d="M52 62v6m24-6v6m-15 8c2 2 4 2 6 0" stroke="#39213d" stroke-width="3" stroke-linecap="round" />
		<path d="M47 73h4m26 0h4" stroke="#ed9fb5" stroke-width="3" stroke-linecap="round" />
	</svg>
{/snippet}

<header class="site-header">
	<div class="shell topbar">
		<div class="brand">{@render mascot(32)} Nightcore Creator</div>
		<a class="github" href="https://github.com/niljub/nightcoremaker">
			<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				<path d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.57.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.68.08-.68 1.13.08 1.72 1.15 1.72 1.15 1 1.72 2.64 1.22 3.28.94.1-.73.39-1.22.71-1.5-2.5-.29-5.12-1.25-5.12-5.56 0-1.23.44-2.23 1.16-3.02-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.15a10.77 10.77 0 0 1 5.65 0c2.15-1.46 3.1-1.15 3.1-1.15.62 1.55.23 2.7.11 2.98.72.79 1.16 1.79 1.16 3.02 0 4.32-2.63 5.27-5.14 5.55.4.35.76 1.03.76 2.08v3.1c0 .3.2.65.78.54A11.25 11.25 0 0 0 12 .75Z" />
			</svg>
			GitHub
		</a>
	</div>
</header>

<main class="shell">
	<input type="file" accept="audio/*,.mp3,.wav" bind:this={audioInput} onchange={chooseAudio} hidden />
	{#if !studioOpen}
		<section class="welcome" aria-labelledby="welcome-title">
			{@render mascot(120)}
			<h1 id="welcome-title">Make it <span>nightcore.</span></h1>
			<p>Remix a song and give it a video of its own.</p>
			<button
				class={['drop-zone', { dragging }]}
				bind:this={dropButton}
				aria-label="Choose an audio file or drop a song here"
				aria-describedby="drop-hint"
				onclick={() => audioInput.click()}
				ondragleave={() => (dragging = false)}
			>
				<span class="drop-icon" aria-hidden="true">
					<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
						<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4" />
					</svg>
				</span>
				<strong>Drop a song here</strong>
				<span class="browse">or browse files</span>
				<span id="drop-hint">MP3, WAV or other supported audio</span>
			</button>
			<p role="status">{preparing ? 'Preparing audio…' : ''}</p>
			{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
		</section>
	{:else}
		<h1 class="studio-heading" bind:this={studioHeading} tabindex="-1">Your studio</h1>
		<div class="studio">
			<section class="preview card" aria-labelledby="preview-title">
				<div class="preview-heading">
					<h2 id="preview-title">Video preview</h2>
					<span class="badge">16:9</span>
				</div>
				<canvas bind:this={canvas} width="1280" height="720" aria-label="16:9 video preview">
					Video preview requires canvas support.
				</canvas>
				<div class="transport">
					<button class="play" disabled={!audio || (preparing && !playing)} onclick={togglePlayback}>
						<span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span>
						{playing ? 'Pause' : 'Play'}
					</button>
					<div class="track">
						<p class="track-name">{fileStem}</p>
						<p role="status">{preparing ? 'Preparing audio…' : audio ? 'Track ready' : 'Choose another audio file'}</p>
					</div>
					<button class="change" onclick={() => audioInput.click()}>Change song</button>
				</div>
				{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
			</section>

			<aside class="card panel" aria-label="Studio controls">
				<section aria-labelledby="sound-title">
					<h2 id="sound-title">Sound</h2>
					<div class="slider">
						<div><label for="speed">Speed</label> <output for="speed">{rate.toFixed(2)}×</output></div>
						<input
							id="speed"
							type="range"
							min="1"
							max="1.5"
							step="0.01"
							value={rate}
							style:--fill={`${(rate - 1) * 200}%`}
							oninput={(event) => {
								rate = event.currentTarget.valueAsNumber;
								queueAudioRender();
							}}
						/>
					</div>
					<div class="slider">
						<div><label for="pitch">Pitch</label> <output for="pitch">{pitch > 0 ? '+' : ''}{pitch.toFixed(2)} st</output></div>
						<input
							id="pitch"
							type="range"
							min="-12"
							max="12"
							step="0.01"
							value={pitch}
							aria-valuetext={`${pitch.toFixed(2)} semitones`}
							style:--fill={`${(pitch + 12) / 24 * 100}%`}
							oninput={(event) => {
								pitch = event.currentTarget.valueAsNumber;
								queueAudioRender();
							}}
						/>
					</div>
					<button class="classic" onclick={() => {
						pitch = classicPitch(rate);
						queueAudioRender();
					}}><span aria-hidden="true">✦</span> Classic nightcore</button>
					<div class="slider">
						<div><label for="volume">Volume</label> <output for="volume">{volume}%</output></div>
						<input
							id="volume"
							type="range"
							min="0"
							max="100"
							value={volume}
							style:--fill={`${volume}%`}
							oninput={(event) => {
								volume = event.currentTarget.valueAsNumber;
								if (gain) gain.gain.value = volume / 100;
							}}
						/>
					</div>
				</section>

				<section aria-labelledby="look-title">
					<h2 id="look-title">Look</h2>
					<label>
						Background image
						<input type="file" accept="image/*" onchange={loadImage} />
					</label>
					{#if imageError}<p class="error" role="alert">{imageError}</p>{/if}
					<label>
						Visualizer style
						<select bind:value={style}>
							<option value="bars">Bars</option>
							<option value="circle">Circle</option>
							<option value="waveform">Waveform</option>
						</select>
					</label>
					<div class="captions">
						<label>Artist <input type="text" bind:value={artist} /></label>
						<label>Title <input type="text" bind:value={title} /></label>
					</div>
				</section>

				<section aria-labelledby="export-title">
					<h2 id="export-title">Export</h2>
					<p>1080p video or WAV audio.</p>
					<div class="actions">
						<button class="primary" disabled={!audio || preparing || exportProgress !== null} onclick={downloadMp4}>
							Export MP4
						</button>
						<button disabled={!audio || preparing} onclick={downloadWav}>Download WAV</button>
						{#if exportProgress !== null}
							<button onclick={() => exportController?.abort()}>Cancel</button>
						{/if}
					</div>
					{#if exportProgress !== null}
						<p>
							<label>Exporting MP4… {exportProgress}% <progress max="100" value={exportProgress}></progress></label>
						</p>
					{/if}
					{#if exportError}<p class="error" role="alert">{exportError}</p>{/if}
				</section>
			</aside>
		</div>
	{/if}
</main>

<footer class="site-footer">
	<div class="shell footer-content">
		<p>Nightcore Creator by <a href="https://github.com/niljub">niljub</a>. Files stay on your device.</p>
		<p>Audio by <a href="https://github.com/cutterbl/SoundTouchJS">SoundTouchJS Core</a> · <a href="https://www.mozilla.org/MPL/2.0/">MPL-2.0</a> · <a href="https://www.npmjs.com/package/@soundtouchjs/core/v/2.1.1">Source</a></p>
	</div>
</footer>

<style>
	:global(body) {
		--pink: #f1b3d5;
		--lilac: #cfb8ed;
		--muted: #beb0c9;
		--border: #41334d;
		--surface: #201827;
		display: flex;
		min-height: 100vh;
		flex-direction: column;
		margin: 0;
		background: #16111d;
		color: #f9f0fa;
		font: 1rem/1.45 system-ui, sans-serif;
		color-scheme: dark;
	}

	.shell {
		box-sizing: border-box;
		width: 100%;
		max-width: 74rem;
		margin-inline: auto;
		padding-inline: clamp(1rem, 4vw, 2rem);
	}

	.site-header, .site-footer {
		background: #1b1422;
	}

	.site-header {
		border-bottom: 1px solid var(--border);
	}

	.topbar, .footer-content {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		min-height: 3.75rem;
	}

	.brand, .github {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		font-size: 0.875rem;
		font-weight: 700;
	}

	.github {
		min-height: 2rem;
		padding: 0 0.65rem;
		border: 1px solid var(--border);
		border-radius: 0.45rem;
		text-decoration: none;
	}

	a { color: var(--muted); }
	a:hover { color: var(--pink); }

	.site-footer {
		border-top: 1px solid var(--border);
		font-size: 0.8125rem;
	}

	.footer-content a {
		text-underline-offset: 0.16em;
	}

	main {
		flex: 1;
		padding-block: 2rem 3rem;
	}

	.welcome {
		max-width: 39rem;
		margin: clamp(0rem, 8vh - 2rem, 3.25rem) auto 0;
		text-align: center;
	}

	.welcome > svg {
		width: clamp(6rem, 22vw, 7.5rem);
		height: auto;
	}

	.welcome > p:not(:empty) {
		margin-top: 0.6rem;
	}

	h1, h2, p {
		margin: 0;
	}

	.welcome h1 {
		margin-top: 0.6rem;
		font-size: clamp(2.25rem, 7vw, 3.65rem);
		font-weight: 800;
		line-height: 1.08;
		letter-spacing: -0.05em;
	}

	h1 span {
		color: var(--pink);
	}

	p {
		color: var(--muted);
	}

	.drop-zone {
		display: flex;
		width: 100%;
		min-height: 13.5rem;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		margin-top: clamp(1.75rem, 4vw, 2.5rem);
		padding: 1.5rem;
		border: 1px dashed #846891;
		border-radius: 1rem;
		background: var(--surface);
		font-weight: 500;
	}

	.drop-zone:hover, .drop-zone.dragging {
		border-color: var(--pink);
		background: #2a1d32;
	}

	.drop-zone > * {
		pointer-events: none;
	}

	.drop-zone strong {
		font-size: 1.125rem;
	}

	.drop-icon {
		display: grid;
		width: 2.75rem;
		height: 2.75rem;
		place-items: center;
		margin-bottom: 0.45rem;
		border: 1px solid #614670;
		border-radius: 0.7rem;
		background: #332340;
		color: var(--pink);
	}

	.browse {
		color: var(--pink);
		text-decoration: underline;
		text-underline-offset: 0.17em;
	}

	#drop-hint {
		margin-top: 0.4rem;
		color: var(--muted);
		font-size: 0.8125rem;
	}

	.studio-heading {
		width: fit-content;
		margin-bottom: 1rem;
		font-size: 1.65rem;
		letter-spacing: -0.03em;
	}

	.studio {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(18.5rem, 20.5rem);
		align-items: start;
		gap: 1rem;
	}

	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 0.85rem;
		background: var(--surface);
	}

	.preview {
		display: grid;
		gap: 0.75rem;
		padding: 0.8rem;
	}

	.panel section {
		display: grid;
		gap: 0.55rem;
		padding: 0.8rem 0.9rem;
	}

	.panel section + section {
		border-top: 1px solid var(--border);
	}

	h2 {
		font-size: 1rem;
	}

	.preview-heading, .transport, .slider > div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.badge {
		border: 1px solid var(--border);
		border-radius: 0.35rem;
		padding: 0.15rem 0.45rem;
		color: var(--lilac);
		font-size: 0.75rem;
		font-weight: 700;
	}

	.track {
		min-width: 0;
		margin-right: auto;
	}

	.track .track-name {
		overflow: hidden;
		color: inherit;
		font-size: 0.875rem;
		font-weight: 700;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.card p {
		font-size: 0.8125rem;
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		border-radius: 0.45rem;
		background: #191325;
	}

	.panel label:has(input:not([type='range']), select, progress) {
		display: grid;
		min-width: 0;
		gap: 0.25rem;
	}

	.captions {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.5rem;
	}

	label, output {
		font-size: 0.875rem;
		font-weight: 650;
	}

	input, select, button {
		font: inherit;
		color: inherit;
		box-sizing: border-box;
	}

	input[type='file'], input[type='text'], select, button {
		min-height: 2.25rem;
		border: 1px solid #796387;
		border-radius: 0.45rem;
		padding: 0.3rem 0.55rem;
		background: #191321;
	}

	input[type='file'], input[type='text'], select, progress {
		width: 100%;
		min-width: 0;
	}

	input[type='file'] {
		padding: 0.3rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	input::file-selector-button {
		margin-inline-end: 0.55rem;
		padding: 0.27rem 0.5rem;
		border: 0;
		border-radius: 0.4rem;
		background: #402e58;
		color: #fcf2ff;
		font: inherit;
		cursor: pointer;
	}

	output {
		color: var(--pink);
		font-variant-numeric: tabular-nums;
	}

	input[type='range'] {
		--track: linear-gradient(90deg, var(--pink) var(--fill), #796387 var(--fill));
		appearance: none;
		display: block;
		width: 100%;
		height: 1.4rem;
		margin: 0;
		border-radius: 0.5rem;
		background: transparent;
		cursor: pointer;
	}

	input[type='range']::-webkit-slider-runnable-track {
		height: 0.35rem;
		border-radius: 1rem;
		background: var(--track);
	}

	input[type='range']::-moz-range-track {
		height: 0.35rem;
		border-radius: 1rem;
		background: var(--track);
	}

	input[type='range']::-webkit-slider-thumb {
		appearance: none;
		width: 1rem;
		height: 1rem;
		margin-top: -0.325rem;
		border-radius: 50%;
		background: #f8d3e8;
	}

	input[type='range']::-moz-range-thumb {
		width: 1rem;
		height: 1rem;
		border: 0;
		border-radius: 50%;
		background: #f8d3e8;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	button {
		background: #33243d;
		font-size: 0.875rem;
		font-weight: 700;
	}

	button:not(:disabled), select {
		cursor: pointer;
	}

	button:not(:disabled):hover, input[type='file']:hover {
		border-color: var(--pink);
	}

	.primary, .play {
		border-color: transparent;
		background: var(--pink);
		color: #24132f;
	}

	.primary:not(:disabled):hover, .play:not(:disabled):hover {
		background: #ffcae5;
	}

	.play {
		min-width: 4.65rem;
	}

	.play span, .classic span {
		margin-inline-end: 0.2rem;
	}

	.classic {
		justify-self: start;
		color: var(--pink);
	}

	.change { white-space: nowrap; }

	button:disabled {
		border-color: var(--border);
		background: #282031;
		color: #a497b4;
	}

	:focus-visible {
		outline: 2px solid #ffe4fa;
		outline-offset: 3px;
	}

	.error {
		color: #ffbec9;
	}

	progress {
		accent-color: var(--pink);
	}

	@media (max-width: 48rem) {
		.studio {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	@media (max-width: 38rem) {
		.footer-content {
			flex-direction: column;
			align-items: flex-start;
			justify-content: center;
			gap: 0.3rem;
			padding-block: 0.8rem;
		}
	}
</style>
