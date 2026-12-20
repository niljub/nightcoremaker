<script>
	import { onMount } from 'svelte';
	import { encodeWav, renderAudio } from '$lib/audio.js';
	import { paintFrame, renderFrame } from '$lib/frames.js';

	const DEFAULT_RATE = 1.25;
	let canvas = $state();
	let audio = $state(null);
	let image = $state(null);
	let artist = $state('');
	let title = $state('');
	let rate = $state(DEFAULT_RATE);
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
	let requestedRate = DEFAULT_RATE;
	let renderedRate = DEFAULT_RATE;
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

	async function prepareAudio(input) {
		const request = ++audioRequest;
		preparing = true;
		audioError = '';
		try {
			const decoded = await input;
			if (request !== audioRequest) return;
			decodedAudio = decoded;
			while (request === audioRequest) {
				const speed = requestedRate;
				if (audio && speed === renderedRate) return;
				let rendered;
				try {
					rendered = await renderAudio(decoded, speed);
				} catch (error) {
					if (speed !== requestedRate) continue;
					throw error;
				}
				if (request !== audioRequest) return;
				if (speed !== requestedRate) continue;

				const resume = Boolean(source);
				const nextPosition = currentTime() * renderedRate / speed;
				stopPlayback();
				audio = rendered;
				renderedRate = speed;
				position = Math.min(rendered.duration, nextPosition);
				if (resume) startPlayback();
				return;
			}
		} catch {
			if (request !== audioRequest) return;
			if (audio) {
				rate = renderedRate;
				requestedRate = renderedRate;
			}
			audioError = 'Could not prepare this audio. Try a supported file such as MP3 or WAV.';
		} finally {
			if (request === audioRequest) preparing = false;
		}
	}

	async function decodeAudio(file) {
		const ctx = audioContext();
		return ctx.decodeAudioData(await file.arrayBuffer());
	}

	function loadAudio(event) {
		const file = event.currentTarget.files[0];
		if (!file) return;
		stopPlayback();
		position = 0;
		audio = null;
		decodedAudio = null;
		fileStem = file.name.replace(/\.[^.]+$/, '');
		const separator = fileStem.indexOf(' - ');
		artist = separator === -1 ? '' : fileStem.slice(0, separator).trim();
		title = separator === -1 ? fileStem : fileStem.slice(separator + 3).trim();
		prepareAudio(decodeAudio(file));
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
	<h1>Nightcore Creator</h1>
	<p>Speed up a track, style its video preview, and download the audio or video.</p>

	<canvas bind:this={canvas} width="1280" height="720" aria-label="16:9 video preview">
		Video preview requires canvas support.
	</canvas>

	<div class="controls">
		<label>
			Audio file
			<input type="file" accept="audio/*,.mp3,.wav" onchange={loadAudio} />
		</label>
		<label>
			Background image
			<input type="file" accept="image/*" onchange={loadImage} />
		</label>
		<label>
			Artist
			<input type="text" bind:value={artist} />
		</label>
		<label>
			Title
			<input type="text" bind:value={title} />
		</label>
		<div class="slider">
			<div><label for="speed">Speed</label> <output for="speed">{rate.toFixed(2)}×</output></div>
			<input
				id="speed"
				type="range"
				min="1"
				max="1.5"
				step="0.01"
				bind:value={rate}
				onchange={(event) => {
					requestedRate = event.currentTarget.valueAsNumber;
					if (decodedAudio && !preparing && (!audio || requestedRate !== renderedRate)) {
						prepareAudio(decodedAudio);
					}
				}}
			/>
		</div>
		<div class="slider">
			<div><label for="volume">Volume</label> <output for="volume">{volume}%</output></div>
			<input
				id="volume"
				type="range"
				min="0"
				max="100"
				value={volume}
				oninput={(event) => {
					volume = event.currentTarget.valueAsNumber;
					if (gain) gain.gain.value = volume / 100;
				}}
			/>
		</div>
		<label>
			Visualizer
			<select bind:value={style}>
				<option value="bars">Bars</option>
				<option value="circle">Circle</option>
				<option value="waveform">Waveform</option>
			</select>
		</label>
		<div class="actions">
			<button disabled={!audio || (preparing && !playing)} onclick={togglePlayback}>
				{playing ? 'Pause' : 'Play'}
			</button>
			<button disabled={!audio || preparing} onclick={downloadWav}>Download WAV</button>
			<button disabled={!audio || preparing || exportProgress !== null} onclick={downloadMp4}>
				Export MP4
			</button>
			{#if exportProgress !== null}
				<button onclick={() => exportController?.abort()}>Cancel</button>
			{/if}
		</div>
	</div>

	{#if preparing}<p role="status">Preparing audio…</p>{/if}
	{#if exportProgress !== null}
		<p>
			<label>Exporting MP4… <progress max="100" value={exportProgress}></progress></label>
			{exportProgress}%
		</p>
	{/if}
	{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
	{#if imageError}<p class="error" role="alert">{imageError}</p>{/if}
	{#if exportError}<p class="error" role="alert">{exportError}</p>{/if}
</main>

<style>
	:global(body) {
		margin: 0;
		background: #18121d;
		color: #f9f1fb;
		font-family: system-ui, sans-serif;
		color-scheme: dark;
	}

	main {
		max-width: 62rem;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	h1, p {
		margin: 0 0 1rem;
	}

	p {
		color: #d3c3db;
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		border-radius: 0.4rem;
		background: #211829;
	}

	.controls {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 1rem;
		margin: 1rem 0;
	}

	.controls > label, .slider {
		display: grid;
		gap: 0.35rem;
		min-width: 0;
	}

	input, select, button {
		font: inherit;
		accent-color: #ef9de5;
	}

	input[type='text'], select, button {
		min-height: 2.4rem;
		border: 1px solid #6d5277;
		border-radius: 0.35rem;
		padding: 0 0.6rem;
		background: #2b2034;
		color: inherit;
	}

	input[type='file'] {
		width: 100%;
	}

	output {
		color: #ef9de5;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: end;
	}

	button:not(:disabled) {
		cursor: pointer;
		background: #783368;
	}

	button:disabled {
		opacity: 0.6;
	}

	.error {
		color: #ffb1be;
	}
</style>
