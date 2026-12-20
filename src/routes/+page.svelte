<script>
	import { onMount } from 'svelte';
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
	let fileStem = '';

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

	async function loadAudio(event) {
		const file = event.currentTarget.files[0];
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
</svelte:head>

<main>
	<header>
		<div class="brand"><span aria-hidden="true">✦</span> NIGHTCORE STUDIO</div>
		<h1>Nightcore <span>Creator</span></h1>
		<p>Make a nightcore remix and give it a video of its own.</p>
	</header>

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
				<p role="status">{preparing ? 'Preparing audio…' : audio ? 'Track ready' : 'Choose an audio file to start'}</p>
			</div>
		</section>

		<section class="media card" aria-labelledby="media-title">
			<h2 id="media-title"><span aria-hidden="true">01</span> Media</h2>
			<label>
				Audio file
				<input type="file" accept="audio/*,.mp3,.wav" onchange={loadAudio} />
			</label>
			<label>
				Background image
				<input type="file" accept="image/*" onchange={loadImage} />
			</label>
			{#if imageError}<p class="error" role="alert">{imageError}</p>{/if}
		</section>

		<section class="audio card" aria-labelledby="audio-title">
			<h2 id="audio-title"><span aria-hidden="true">02</span> Audio</h2>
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
			{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
		</section>

		<section class="visualizer card" aria-labelledby="visualizer-title">
			<h2 id="visualizer-title"><span aria-hidden="true">03</span> Visualizer</h2>
			<label>
				Style
				<select bind:value={style}>
					<option value="bars">Bars</option>
					<option value="circle">Circle</option>
					<option value="waveform">Waveform</option>
				</select>
			</label>
		</section>

		<section class="text card" aria-labelledby="text-title">
			<h2 id="text-title"><span aria-hidden="true">04</span> Text</h2>
			<label>Artist <input type="text" bind:value={artist} /></label>
			<label>Title <input type="text" bind:value={title} /></label>
		</section>

		<section class="export card" aria-labelledby="export-title">
			<h2 id="export-title"><span aria-hidden="true">05</span> Export</h2>
			<p>1080p video or WAV audio. Files stay on this device.</p>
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
	</div>
</main>

<style>
	:global(body) {
		margin: 0;
		background:
			radial-gradient(ellipse at 10% 0%, #382048 0%, transparent 52%),
			radial-gradient(ellipse at 100% 20%, #212347 0%, transparent 45%),
			#110e1b;
		color: #fcf2ff;
		font: 1rem/1.45 system-ui, sans-serif;
		color-scheme: dark;
	}

	main {
		--pink: #ffb7ea;
		--lilac: #cabaff;
		--muted: #d3c7e4;
		--border: #514163;
		max-width: 76rem;
		margin: auto;
		padding: clamp(1.75rem, 5vw, 3.75rem) clamp(1rem, 4vw, 2rem);
	}

	header {
		margin-bottom: clamp(1.4rem, 4vw, 2.4rem);
	}

	.brand, .badge, h2 span {
		color: var(--lilac);
		font: 700 0.75rem/1.4 system-ui, sans-serif;
		letter-spacing: 0.13em;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 0.65rem;
	}

	.brand span {
		display: grid;
		place-items: center;
		width: 1.8rem;
		height: 1.8rem;
		border: 1px solid #855b9d;
		border-radius: 0.6rem;
		background: #3d2450;
		color: var(--pink);
		box-shadow: 0 0 1.1rem #ce73f13b;
		font-size: 1rem;
		letter-spacing: 0;
	}

	h1, h2, p {
		margin: 0;
	}

	h1 {
		margin: 0.45rem 0 0.35rem;
		font-size: clamp(2.2rem, 7vw, 4.65rem);
		font-weight: 850;
		line-height: 1.05;
		letter-spacing: -0.055em;
	}

	h1 span {
		color: var(--pink);
		text-shadow: 0 0 2rem #e181d459;
	}

	p {
		color: var(--muted);
	}

	.studio {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(20rem, 0.95fr);
		grid-template-areas:
			'preview preview media'
			'preview preview audio'
			'visualizer text export';
		gap: 0.9rem;
	}

	.card {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 0.75rem;
		padding: clamp(0.9rem, 2vw, 1.2rem);
		border: 1px solid var(--border);
		border-radius: 1.15rem;
		background: linear-gradient(145deg, #261c36, #1d172b 76%);
	}

	.preview {
		grid-area: preview;
		justify-content: space-between;
		border-color: #78598f;
		background: linear-gradient(150deg, #322143, #1d182c 80%);
		box-shadow: 0 0 2rem #be73eb20;
	}

	.media { grid-area: media; }
	.audio { grid-area: audio; }
	.visualizer { grid-area: visualizer; }
	.text { grid-area: text; }
	.export { grid-area: export; }

	h2 {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		font-size: 1.1rem;
	}

	h2 span {
		color: var(--pink);
	}

	.preview-heading, .transport, .slider > div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.badge {
		border: 1px solid var(--border);
		border-radius: 2rem;
		padding: 0.2rem 0.55rem;
		background: #1a1428;
	}

	.transport {
		justify-content: flex-start;
	}

	.transport p, .card p {
		font-size: 0.88rem;
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		border-radius: 0.7rem;
		background: #191325;
		box-shadow: 0 0 0 1px #776089;
	}

	.card > label, .export p label {
		display: grid;
		gap: 0.35rem;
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
		min-height: 2.65rem;
		border: 1px solid #675477;
		border-radius: 0.65rem;
		padding: 0.45rem 0.7rem;
		background: #191425;
	}

	input[type='file'], input[type='text'], select, progress {
		width: 100%;
	}

	input[type='file'] {
		padding: 0.3rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	input::file-selector-button {
		margin-inline-end: 0.55rem;
		padding: 0.45rem 0.55rem;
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
		--track: linear-gradient(90deg, var(--pink) 0%, var(--lilac) var(--fill), #7e688f var(--fill));
		appearance: none;
		display: block;
		width: 100%;
		height: 1.65rem;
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
		background: #fff0fb;
		box-shadow: 0 0 0.6rem #ffa8e382;
	}

	input[type='range']::-moz-range-thumb {
		width: 1rem;
		height: 1rem;
		border: 0;
		border-radius: 50%;
		background: #fff0fb;
		box-shadow: 0 0 0.6rem #ffa8e382;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	button {
		background: #38294b;
		font-size: 0.875rem;
		font-weight: 750;
	}

	button:not(:disabled), select {
		cursor: pointer;
	}

	button:not(:disabled):hover, input[type='file']:hover {
		border-color: var(--pink);
	}

	.primary, .play {
		border-color: transparent;
		background: linear-gradient(115deg, var(--pink), var(--lilac));
		color: #24132f;
	}

	.primary:not(:disabled):hover, .play:not(:disabled):hover {
		box-shadow: 0 0 0.85rem #ffb7ea60;
	}

	.play {
		min-width: 5rem;
	}

	button span {
		margin-inline-end: 0.2rem;
	}

	.classic {
		align-self: start;
		color: var(--pink);
	}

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

	@media (max-width: 55rem) {
		.studio {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			grid-template-areas:
				'preview preview'
				'media audio'
				'visualizer text'
				'export export';
		}
	}

	@media (max-width: 38rem) {
		.studio {
			display: flex;
			flex-direction: column;
		}
	}
</style>
