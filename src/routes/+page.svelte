<script>
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	const kiraArt = base + '/kira-01.svg';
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

<header class="site-header">
	<div class="shell topbar">
		<div class="brand"><span class="brand-mark" aria-hidden="true">♫</span> NIGHTCORE<span class="brand-slash">//</span>CREATOR</div>
		<span class="network"><span aria-hidden="true">●</span> KIRA’S AFTER HOURS</span>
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
			<div class="window-bar"><span>♫ &nbsp; NIGHTCORE CREATOR.EXE</span><span class="window-lights" aria-hidden="true">_ ▫ ×</span></div>
			<div class="landing-grid">
				<div class="welcome-inner">
					<p class="eyebrow"><span aria-hidden="true">✦</span> KIRA’S AFTER HOURS / VOL. 01</p>
					<h1 id="welcome-title">Make it<br /><span>nightcore.</span></h1>
					<p class="intro">Bring a song. Turn up the speed and pitch. Leave with a remix and its own video.</p>
					<div class="load-bay">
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
							<span class="browse">Browse files <span aria-hidden="true">»</span></span>
							<span id="drop-hint">MP3, WAV or other supported audio</span>
						</button>
						<p role="status">{preparing ? 'Preparing audio…' : ''}</p>
						{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
					</div>
					<ol class="steps" aria-label="How it works">
						<li><span>01</span> Pick a song</li>
						<li><span>02</span> Tune the mix</li>
						<li><span>03</span> Export</li>
					</ol>
				</div>
				<figure class="kira-card">
					<div class="kira-index" aria-hidden="true"><span>SELECT 01</span><span>◆ ◆ ◆</span></div>
					<div class="kira-stage">
						<span class="kira-orbit" aria-hidden="true"></span>
						<span class="spark spark-one" aria-hidden="true">✦</span>
						<span class="spark spark-two" aria-hidden="true">✧</span>
						<img src={kiraArt} alt="Kira, a purple-haired DJ in silver headphones, holding an iridescent CD" width="580" height="860" fetchpriority="high" />
					</div>
					<figcaption><span class="kira-name">KIRA<span>_</span></span><span class="kira-role">RESIDENT DJ</span></figcaption>
				</figure>
			</div>
			<div class="status-strip"><span><span aria-hidden="true">●</span> FILES STAY ON DEVICE</span><span>WAV / MP4 EXPORT</span></div>
		</section>
	{:else}
		<div class="studio-banner">
			<h1 class="studio-heading" bind:this={studioHeading} tabindex="-1"><span class="eyebrow">KIRA’S AFTER HOURS / TRACK EDITOR</span> Your studio</h1>
			<div class="studio-kira" aria-hidden="true"><span>DJ KIRA <b>●</b></span><img src={kiraArt} alt="" width="580" height="860" /></div>
		</div>
		<div class="studio">
			<section class="preview card" aria-labelledby="preview-title">
				<div class="preview-heading">
					<h2 id="preview-title"><span aria-hidden="true">▣</span> Video preview</h2>
					<span class="badge">16:9</span>
				</div>
				<canvas bind:this={canvas} width="1280" height="720" aria-label="16:9 video preview">
					Video preview requires canvas support.
				</canvas>
				<div class="transport">
					<button class="play" disabled={!audio || (preparing && !playing)} onclick={togglePlayback}>
						<span aria-hidden="true">{playing ? 'Ⅱ' : '▶︎'}</span>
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
					<h2 id="sound-title"><span aria-hidden="true">01 /</span> Sound</h2>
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
					<h2 id="look-title"><span aria-hidden="true">02 /</span> Look</h2>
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
					<h2 id="export-title"><span aria-hidden="true">03 /</span> Export</h2>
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
		<p><span class="footer-badge" aria-hidden="true">AFTER HOURS</span> Nightcore Creator by <a href="https://github.com/niljub">niljub</a>. Files stay on your device.</p>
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

	h1, h2, p {
		margin: 0;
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

	/* A fan shrine and a media player, without fake controls or autoplay. */
	:global(body) {
		--pink: #ffa1e7;
		--lilac: #cabaff;
		--muted: #c9c4e7;
		--border: #5b5282;
		--surface: #181633;
		--ice: #a4ffef;
		--mono: 'Lucida Console', 'Courier New', monospace;
		background-color: #100e2a;
		background-image:
			radial-gradient(circle at 15% 11%, #454073 1px, transparent 1.5px),
			radial-gradient(circle at 70% 50%, #785989 1px, transparent 1.5px),
			radial-gradient(ellipse at 50% 20%, #282252 0%, transparent 65%);
		background-size: 41px 43px, 71px 63px, 100% 100%;
		color: #faf4ff;
		font-family: Tahoma, Verdana, sans-serif;
	}

	.site-header, .site-footer { background: #100d25; }
	.site-header { box-shadow: 0 2px #33244e, 0 4px #0e0b22; }
	.topbar { min-height: 3.5rem; }
	.brand, .network, .window-bar, .status-strip, .eyebrow, .footer-badge {
		font-family: var(--mono);
		letter-spacing: 0.06em;
	}
	.brand { gap: 0.28rem; white-space: nowrap; }
	.brand-mark {
		display: grid;
		width: 1.8rem;
		height: 1.8rem;
		place-items: center;
		margin-right: 0.3rem;
		border: 1px solid #feaeed;
		background: linear-gradient(#eea3ef, #8b5bd1);
		color: #210f40;
		box-shadow: inset 0 0 0 2px #522d83;
	}
	.brand-slash { color: var(--pink); }
	.network { color: var(--muted); font-size: 0.7rem; }
	.network span, .status-strip span span { color: var(--ice); }
	.github, .card, .badge, canvas, input[type='file'], input[type='text'], select, button {
		border-radius: 0;
	}
	.github { background: #251d48; box-shadow: inset 0 1px #605481; }
	main { padding-block: clamp(2.1rem, 8vh, 5rem) 3rem; }
	.welcome {
		max-width: 62rem;
		margin: 0 auto;
		border: 1px solid #a48ac9;
		background: var(--surface);
		text-align: left;
		box-shadow: 4px 4px #080718, 8px 8px #332555;
	}
	.window-bar, .status-strip {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.48rem 0.75rem;
		font-size: 0.73rem;
		font-weight: 700;
	}
	.window-bar {
		color: #1e1036;
		background: linear-gradient(#e9d8ff, #ac9ce6 48%, #9e86d4 52%, #cb9cdc);
		border-bottom: 1px solid #e6bef2;
	}
	.window-lights { white-space: nowrap; }
	.welcome-inner {
		position: relative;
		isolation: isolate;
		display: grid;
		grid-template-columns: minmax(0, 1fr) clamp(9rem, 26vw, 19rem);
		align-items: center;
		gap: 1rem;
		padding: clamp(1.2rem, 4vw, 3.2rem);
		background:
			repeating-linear-gradient(0deg, #19153355 0 1px, transparent 1px 5px),
			radial-gradient(ellipse at 85% 50%, #542d78 0%, transparent 54%),
			linear-gradient(115deg, #181536, #241a49 62%, #181334);
	}
	.eyebrow {
		color: var(--ice);
		font-size: clamp(0.65rem, 1.7vw, 0.83rem);
		font-weight: 700;
	}
	.welcome h1 {
		font: 900 clamp(2.65rem, 7.6vw, 6.25rem)/0.88 Arial, sans-serif;
		letter-spacing: -0.07em;
		text-transform: uppercase;
		margin: 0.25em 0;
		text-shadow: 0.045em 0.045em #4b3b87;
	}
	.welcome h1 span { color: var(--pink); text-shadow: 0.045em 0.045em #753e8b; }
	.spark { position: absolute; color: #fee1ff; text-shadow: 0 0 0.6em #dba3ff; }
	.spark-one { top: -0.35em; right: 3%; font-size: 2rem; }
	.spark-two { bottom: 1.15em; left: 3%; font-size: 1.45rem; color: var(--ice); }
	.load-bay { border-top: 1px solid var(--border); padding: 1rem clamp(1rem, 4vw, 2.1rem); }
	.load-bay > p:not(:empty) { margin-top: 0.6rem; }
	.drop-zone {
		position: relative;
		min-height: 8.25rem;
		gap: 0.22rem;
		margin: 0;
		padding: 0.8rem;
		border-color: #a49ada;
		background: #100e27;
		box-shadow: inset 0 0 0 4px #241e45;
	}
	.drop-zone:hover, .drop-zone.dragging { background: #20183d; }
	.drop-zone strong { letter-spacing: 0.015em; }
	.drop-icon {
		width: 1.95rem;
		height: 1.95rem;
		margin: 0;
		border-radius: 0;
		color: var(--ice);
		background: #241e45;
	}
	.drop-icon svg { width: 1.06rem; height: auto; }
	.browse { font-size: 0.85rem; }
	#drop-hint { margin-top: 0.15rem; }
	.status-strip {
		border-top: 1px solid var(--border);
		background: #100e27;
		color: var(--muted);
		font-size: 0.68rem;
	}
	.studio-heading .eyebrow { display: block; margin-bottom: 0.35rem; color: var(--ice); }
	.card { box-shadow: 3px 3px #0b081b; }
	.preview-heading, .panel h2 {
		padding: 0.35rem 0.55rem;
		border: 1px solid #8976b4;
		background: linear-gradient(#392862, #2b204e);
		font-family: var(--mono);
	}
	.preview-heading h2 span, .panel h2 span { color: var(--pink); }
	canvas { outline: 1px solid #09071c; }
	.transport {
		border: 1px solid var(--border);
		padding: 0.5rem;
		background: #100e27;
	}
	.track .track-name, output, .badge { font-family: var(--mono); color: var(--ice); }
	.badge { white-space: nowrap; }
	button:not(.drop-zone) { box-shadow: inset 0 1px #ffffff30, inset 0 -2px #100f295c; }
	.primary, .play {
		border-color: #ffc9f0;
		background: linear-gradient(#ffd2f1, #ed99d7);
	}
	.primary:not(:disabled):hover, .play:not(:disabled):hover { background: #ffd5f4; }
	button:disabled { border-color: var(--border); }
	input[type='text'], input[type='file'], select { background: #110f28; }
	input::file-selector-button { border-radius: 0; }
	input[type='range'] { --track: linear-gradient(90deg, #eca0e0 var(--fill), #5e527e var(--fill)); }
	input[type='range']::-webkit-slider-thumb { border-radius: 1px; border: 1px solid #e9cdff; background: #b6a1e2; }
	input[type='range']::-moz-range-thumb { border-radius: 1px; border: 1px solid #e9cdff; background: #b6a1e2; }
	.footer-badge {
		display: inline-block;
		margin-right: 0.35rem;
		padding: 0.035rem 0.35rem;
		border: 1px solid #8e6ab1;
		background: #362256;
		color: #fee4fc;
	}
	@media (max-width: 36rem) {
		.network { display: none; }
		.welcome-inner { grid-template-columns: minmax(0, 1fr) minmax(4.5rem, 27%); gap: 0.55rem; }
		.welcome h1 { font-size: clamp(1.85rem, 8.6vw, 3.1rem); }
		.spark-one { font-size: 1.3rem; }
		.spark-two { bottom: -0.55rem; font-size: 1.1rem; }
		.transport { flex-wrap: wrap; }
		.track { flex: 1 1 6rem; }
	}

	@media (max-width: 22rem) {
		.topbar { gap: 0.45rem; }
		.brand, .github { font-size: 0.72rem; }
		.brand-mark { width: 1.45rem; height: 1.45rem; margin-right: 0.15rem; }
		.github { padding-inline: 0.45rem; }
		.welcome h1 { font-size: 1.7rem; }
	}
	/* Kira's fan-site front page and the companion player skin. */
	.landing-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(14rem, 0.63fr);
		background:
			repeating-linear-gradient(0deg, #19153355 0 1px, transparent 1px 5px),
			radial-gradient(ellipse at 82% 50%, #513679 0%, transparent 58%),
			linear-gradient(115deg, #181536, #241a49 62%, #181334);
	}
	.welcome-inner {
		display: block;
		padding: clamp(1.05rem, 4vw, 2.85rem);
		background: transparent;
	}
	.welcome h1 { font-size: clamp(2.5rem, 6.05vw, 5.2rem); }
	.intro { max-width: 24rem; font-size: 0.95rem; }
	.load-bay {
		border: 0;
		padding: 0;
		margin-top: clamp(0.9rem, 3vw, 1.65rem);
	}
	.drop-zone { border-radius: 0; min-height: 7rem; }
	.steps {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem 0.9rem;
		padding: 0;
		margin: 0.8rem 0 0;
		list-style: none;
		color: var(--muted);
		font: 0.7rem/1.35 var(--mono);
	}
	.steps li { white-space: nowrap; }
	.steps span { color: var(--ice); }
	.kira-card {
		min-width: 0;
		display: flex;
		flex-direction: column;
		margin: clamp(0.7rem, 2.5vw, 1.5rem);
		margin-inline-start: 0;
		overflow: hidden;
		border: 1px solid #9a7cb9;
		background: #211632;
		box-shadow: 3px 3px #100b22, inset 0 0 0 1px #171126;
	}
	.kira-index, .kira-card figcaption {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.3rem;
		padding: 0.35rem 0.6rem;
		font-family: var(--mono);
		letter-spacing: 0.08em;
	}
	.kira-index {
		background: #211435;
		border-bottom: 1px solid #8665a8;
		color: #ecd4f9;
		font-size: 0.65rem;
	}
	.kira-index span:last-child { color: var(--pink); }
	.kira-stage {
		position: relative;
		isolation: isolate;
		display: grid;
		flex: 1;
		place-items: center;
		min-height: 0;
		aspect-ratio: 0.91;
		background:
			repeating-linear-gradient(0deg, transparent 0 7px, #d5b3fa16 8px 9px),
			repeating-linear-gradient(90deg, transparent 0 7px, #d5b3fa11 8px 9px),
			radial-gradient(circle at 54% 37%, #8f52a3, #37225a 59%, #23163a 82%);
	}
	.kira-orbit {
		position: absolute;
		z-index: -1;
		width: 77%;
		aspect-ratio: 1;
		border: 1px solid #e8c1f5a8;
		border-radius: 50%;
		background:
			repeating-radial-gradient(circle, transparent 0 7px, #32145175 8px 9px),
			conic-gradient(from 25deg, #544082, #eac5fa, #7261ab, #a4fff3, #62478e, #f8aeed, #544082);
		box-shadow: 0 0 0 6px #160d2b88, 0 0 0 7px #b489c59e;
	}
	.kira-stage img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
		filter: drop-shadow(0 3px 2px #0e0716bf);
	}
	.kira-stage .spark { z-index: 1; pointer-events: none; }
	.kira-stage .spark-one { top: 7%; right: 7%; }
	.kira-stage .spark-two { bottom: 12%; left: 7%; }
	.kira-card figcaption { background: #271f47; border-top: 1px solid #9a7cb9; }
	.kira-name { font-size: 1.2rem; font-weight: 900; color: #fff0ff; }
	.kira-name span, .studio-kira b { color: var(--ice); }
	.kira-role { color: var(--pink); font-size: 0.65rem; }
	.studio-banner {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.95rem;
	}
	.studio-heading { margin: 0; }
	.studio-kira {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding-left: 0.55rem;
		border: 1px solid #9573b9;
		background: #251942;
		white-space: nowrap;
		font: 700 0.65rem var(--mono);
		color: var(--pink);
	}
	.studio-kira img { width: 3.2rem; height: 2.75rem; object-fit: cover; object-position: center top; background: #513677; }

	@media (max-width: 44rem) {
		.landing-grid { grid-template-columns: minmax(0, 1fr) minmax(7rem, 0.65fr); align-items: start; }
		.welcome h1 { font-size: clamp(1.75rem, 6.6vw, 3rem); }
		.kira-stage { aspect-ratio: 0.74; }
		.kira-index { font-size: 0.6rem; padding: 0.3rem; }
		.kira-card figcaption { display: grid; padding: 0.25rem 0.35rem; gap: 0.05rem; }
		.kira-name { font-size: 0.9rem; }
		.kira-role { font-size: 0.55rem; }
	}
	@media (max-width: 31rem) {
		.landing-grid {
			grid-template-columns: minmax(0, 1fr) minmax(5.5rem, 0.58fr);
			gap: 0.35rem 0.5rem;
			padding: 0.85rem;
			align-items: start;
		}
		.welcome-inner { display: contents; }
		.welcome-inner > .eyebrow { grid-area: 1 / 1; align-self: end; }
		.welcome h1 { grid-area: 2 / 1; margin: 0; align-self: center; }
		.intro { grid-area: 3 / 1; font-size: 0.83rem; }
		.kira-card { grid-area: 1 / 2 / 4; margin: 0; align-self: center; }
		.kira-stage { aspect-ratio: 0.85; }
		.kira-index span:last-child { display: none; }
		.load-bay { grid-area: 4 / 1 / 5 / -1; margin-top: 0.5rem; }
		.steps { grid-area: 5 / 1 / 6 / -1; gap: 0.3rem 0.6rem; margin-top: 0.25rem; }
		.status-strip { font-size: 0.55rem; }
		.studio-kira > span { display: none; }
	}
	@media (max-width: 22rem) {
		.welcome h1 { font-size: 1.62rem; }
	}

</style>
