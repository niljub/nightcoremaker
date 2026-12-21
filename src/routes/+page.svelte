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

<div class="browser">
<header class="site-header">
	<div class="browser-caption"><span><b aria-hidden="true">♫</b> Kira’s After Hours - Internet Night Explorer</span><span class="window-lights" aria-hidden="true"><i>_</i><i>□</i><i>×</i></span></div>
	<div class="topbar">
		<div class="brand"><span>Address</span><code>nightcore://kira/after-hours</code></div>
		<a class="github" href="https://github.com/niljub/nightcoremaker">GitHub <span aria-hidden="true">»</span></a>
	</div>
</header>

<main class="shell">
	<input type="file" accept="audio/*,.mp3,.wav" bind:this={audioInput} onchange={chooseAudio} hidden />
	{#if !studioOpen}
		<section class="welcome" aria-labelledby="welcome-title">
			<div class="masthead">
				<div class="eyebrow"><span aria-hidden="true">◆</span> KIRA’S AFTER HOURS <span aria-hidden="true">◆</span></div>
				<h1 id="welcome-title">Make it <span>nightcore.</span></h1>
				<p>Speed up a song, pitch it up, and make it your own.</p>
			</div>
			<div class="news-strip"><span>★ ON AIR</span><span>Welcome to Kira’s corner of the web!</span></div>
			<div class="landing-grid">
				<aside class="noticeboard" aria-label="About the site">
					<div class="notice">
						<h2 class="panel-title">Site info</h2>
						<dl><dt>HOST</dt><dd>Kira</dd><dt>GENRE</dt><dd>Nightcore</dd><dt>FILES</dt><dd>Stay on your device</dd></dl>
					</div>
					<div class="stickers" aria-label="Site badges">
						<span class="microbadge badge-html"><b>HTML</b><span>POWERED</span></span>
						<span class="microbadge badge-audio"><b>♫</b><span>HEADPHONES<br />RECOMMENDED</span></span>
					</div>
				</aside>
				<figure class="kira-card">
					<div class="panel-title">DJ PROFILE <span aria-hidden="true">[01]</span></div>
					<div class="kira-stage">
						<span class="kira-orbit" aria-hidden="true"></span>
						<span class="spark spark-one" aria-hidden="true">✦</span>
						<span class="spark spark-two" aria-hidden="true">✶</span>
						<span class="spark spark-three" aria-hidden="true">✧</span>
						<img src={kiraArt} alt="Kira, a purple-haired DJ in silver headphones, holding an iridescent CD" width="580" height="860" fetchpriority="high" />
					</div>
					<figcaption><strong>Kira</strong><span>★ RESIDENT DJ ★</span></figcaption>
				</figure>
				<div class="welcome-inner">
					<div class="load-bay">
						<h2 class="panel-title">01 / Open a song</h2>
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
							<span class="browse">Browse files… <span aria-hidden="true">»</span></span>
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
			</div>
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
						<span aria-hidden="true">{playing ? 'Ⅱ' : '▸'}</span>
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
		<p><span class="footer-badge" aria-hidden="true">♫</span> Nightcore Creator by <a href="https://github.com/niljub">niljub</a>. Files stay on your device.</p>
		<p>Audio by <a href="https://github.com/cutterbl/SoundTouchJS">SoundTouchJS Core</a> · <a href="https://www.mozilla.org/MPL/2.0/">MPL-2.0</a> · <a href="https://www.npmjs.com/package/@soundtouchjs/core/v/2.1.1">Source</a></p>
	</div>
</footer>
</div>

<style>
	:global(body) {
		--ink: #190e3c;
		--bevel: #55416d;
		--chrome: #d7cded;
		--titlebar: linear-gradient(90deg, #451379 0%, #7534a7 58%, #b05aa6 100%);
		--dots: radial-gradient(circle, #c0a3f4 1px, transparent 1.4px);
		margin: 0;
		min-width: 0;
		min-height: 100vh;
		background-color: #1d0f3f;
		background-image: radial-gradient(circle, #8261a8 1px, transparent 1.4px), radial-gradient(circle, #dfb2fa 1px, transparent 1.5px), repeating-linear-gradient(45deg, #221348 0 1px, transparent 1px 5px);
		background-size: 41px 41px, 71px 71px, auto;
		background-position: 0 0, 19px 25px, 0 0;
		color: var(--ink);
		font: 13px/1.45 Verdana, Geneva, sans-serif;
	}
	.browser {
		box-sizing: border-box;
		width: min(950px, calc(100% - 32px));
		margin: 24px auto;
		background: var(--chrome);
		border: 2px solid;
		border-color: #fff #46325b #46325b #fff;
		box-shadow: 5px 5px #0e0722;
		padding: 2px;
	}
	h1, h2, p, figure, dl, dd { margin: 0; }
	a { color: #381e93; text-decoration: underline; }
	a:hover { color: #790868; }
	.browser-caption, .panel-title, .studio-heading, .preview-heading, .panel h2 {
		background: var(--titlebar);
		color: #fff;
		font-family: Tahoma, Verdana, sans-serif;
		font-weight: 700;
		text-shadow: 1px 1px #461358;
	}
	.browser-caption { display: flex; align-items: center; justify-content: space-between; gap: .35rem; padding: 3px 4px; font-size: 13px; }
	.browser-caption b { color: #4a2265; background: #e8dbff; padding: 0 .23em; text-shadow: none; }
	.window-lights { display: inline-flex; gap: 2px; flex: none; }
	.window-lights i { width: 15px; text-align: center; font: bold 12px/14px Arial, sans-serif; color: #2c1844; background: var(--chrome); border: 1px outset #e2d6f5; text-shadow: none; }
	.topbar, .footer-content { display: flex; align-items: center; justify-content: space-between; gap: .45rem 1rem; padding: 5px 7px; }
	.brand { display: flex; flex: 1; align-items: center; gap: .5rem; min-width: 0; }
	.brand code { min-width: 0; flex: 1; padding: 1px 6px; background: #fbf8ff; border: 2px inset #e2d3f0; overflow-wrap: anywhere; }
	.github { flex: none; font-weight: bold; }
	main.shell { border: 2px inset #dfd1f6; background: #ede5fa; }
	.masthead {
		padding: 22px 10px 24px;
		text-align: center;
		color: #fff;
		background-color: #41236f;
		background-image: var(--dots), radial-gradient(ellipse at 48% 150%, #c24da9, transparent 68%), repeating-linear-gradient(0deg,#1d09452b 0 1px,transparent 1px 4px);
		background-size: 19px 19px, auto, auto;
	}
	.eyebrow { font: bold 11px/1.4 'Courier New', monospace; letter-spacing: .16em; }
	.eyebrow span { color: #ffa9de; }
	.masthead h1 { font: italic 900 clamp(2.35rem, 6.5vw, 4.65rem)/1 'Arial Black', Arial, sans-serif; letter-spacing: -.055em; margin: .2em 0; color: #fff9ff; -webkit-text-stroke: 1px #662c9a; text-shadow: 2px 2px #632b9a, 4px 4px #271047; }
	.masthead h1 span { color: #ffafe7; }
	.masthead p { font-size: 12px; color: #fff; }
	.news-strip { display: flex; gap: .8em; align-items: center; padding: 4px 9px; background: #220c45; border-block: 1px solid #fc9ee0; color: #eeceff; font: bold 12px/1.35 'Courier New', monospace; }
	.news-strip span:first-child { color: #ffe06c; white-space: nowrap; }
	.landing-grid { display: grid; grid-template-columns: minmax(114px, .52fr) minmax(0, 1.35fr) minmax(0, 1fr); align-items: start; gap: 9px; padding: 10px; background: repeating-linear-gradient(135deg,#e9e0fa 0 5px,#e6dbf8 5px 10px); }
	.notice, .kira-card, .load-bay, .steps { border: 1px solid var(--bevel); background: #f9f3ff; box-shadow: 2px 2px #c5b3e1; min-width: 0; }
	.panel-title { display: flex; justify-content: space-between; align-items: center; gap: .25em; font-size: 12px; padding: 4px 6px; }
	.notice dl { padding: .5em; }
	.notice dt { font: bold 11px 'Courier New', monospace; color: #654288; }
	.notice dd + dt { margin-top: .55em; }
	.stickers { display: grid; justify-items: start; gap: 6px; margin-top: 12px; }
	.microbadge { box-sizing: border-box; display: inline-flex; align-items: stretch; width: 88px; height: 31px; border: 2px ridge #ecdaff; color: white; font: bold 8px/1.02 'Courier New', monospace; }
	.microbadge > * { display: grid; place-content: center; padding: 1px 3px; }
	.microbadge b { flex: none; font-size: 10px; }
	.badge-html { background: #342881; }
	.badge-html b { background: #b6ecfb; color: #211a5c; }
	.badge-audio { background: #36174f; }
	.badge-audio b { background: #ec9fcd; color: #321143; font-size: 15px; }
	.kira-stage { position: relative; display: grid; place-items: center; isolation: isolate; overflow: hidden; min-height: 335px; background: radial-gradient(circle at 50% 48%, #b779c4 0%, #7046a5 37%, #27114e 80%); }
	.kira-stage::before { content: ''; position: absolute; inset: 0; z-index: -2; background: var(--dots) 0 0 / 17px 17px, repeating-linear-gradient(0deg, #160b2c25 0 1px, #0000 1px 3px); }
	.kira-orbit { position: absolute; z-index: -1; width: 81%; aspect-ratio: 1; border-radius: 50%; border: 1px solid #f6dbff; background: radial-gradient(circle, #3b245c 0 8%, #d2a3e4 9% 9.5%, transparent 10%), repeating-radial-gradient(circle, #fff5 0 1px, transparent 1px 7px), conic-gradient(#d08aef, #c1e9fa, #efb4c9, #887ad3, #cdf8e2, #d08aef); box-shadow: 0 0 0 4px #dfc5ff30; }
	.kira-stage img { display: block; position: relative; width: min(69%, 244px); height: auto; filter: drop-shadow(4px 3px 0 #361b66); }
	.spark { position: absolute; color: #ffeffe; font-size: 1.6rem; text-shadow: 2px 2px #9f48af; }
	.spark-one { inset: 11% 13% auto auto; }
	.spark-two { inset: auto auto 15% 11%; color: #d4fffc; }
	.spark-three { inset: 24% auto auto 11%; font-size: 1.05rem; }
	.kira-card figcaption { display: flex; justify-content: space-between; align-items: center; gap: .35em; padding: 4px 8px; background: #fbd7f7; border-top: 1px solid #86508d; font: bold 11px 'Courier New', monospace; }
	.kira-card figcaption strong { font: bold 17px Tahoma, sans-serif; }
	.drop-zone { display: flex; width: calc(100% - 14px); margin: 7px; min-height: 154px; flex-direction: column; justify-content: center; align-items: center; gap: 5px; background: #f3e7fc; border: 1px dashed #8353a2; }
	.drop-zone > * { pointer-events: none; }
	.drop-zone.dragging, .drop-zone:hover { background: #fbe0fa; border-color: #922668; }
	.drop-icon { display: grid; place-items: center; width: 34px; height: 32px; border: 2px outset #f7e8ff; color: #4e256d; background: linear-gradient(#fdf1ff,#d3b3f2); }
	.drop-zone strong { font-size: 15px; }
	.browse { display: inline-block; padding: 3px 8px; background: linear-gradient(#fef8ff,#d6c1ed); border: 2px outset #e4caf7; color: #381e93; text-decoration: underline; }
	#drop-hint { font-size: 10px; }
	.load-bay > p:not(:empty) { padding: 0 7px 7px; }
	.steps { margin: 8px 0 0; padding: 5px 8px; list-style: none; font: 12px/1.65 Tahoma, sans-serif; }
	.steps span { color: #632778; font: bold 11px 'Courier New', monospace; }
	.site-footer { font: 11px/1.35 Tahoma, sans-serif; }
	.footer-content { flex-wrap: wrap; }
	.footer-badge { font-weight: bold; color: #541d78; }

	/* Studio: player skin with a recessed display and physical-looking controls. */
	.studio-banner { display: flex; justify-content: space-between; align-items: center; gap: .45rem; background: var(--titlebar); padding: 4px 7px; color: #fff; }
	.studio-heading { font-size: 17px; background: none; }
	.studio-heading .eyebrow { display: block; letter-spacing: .06em; }
	.studio-kira { display: flex; align-items: center; gap: .4em; white-space: nowrap; font: bold 10px 'Courier New', monospace; }
	.studio-kira b { color: #abffc2; }
	.studio-kira img { width: 35px; height: 32px; object-fit: cover; object-position: center top; background: #532478; border: 1px inset #ddc5fd; }
	.studio { display: grid; grid-template-columns: minmax(0, 1fr) minmax(225px, .62fr); gap: 8px; align-items: start; padding: 7px; background: #b6a8cb; }
	.card { min-width: 0; border: 2px outset #cfbfe2; background: #ddd2eb; }
	.preview { display: grid; gap: 6px; padding: 4px; }
	.preview-heading, .panel h2 { font-size: 13px; padding: 3px 5px; }
	.preview-heading, .transport, .slider > div { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
	.badge { color: #fff; font: 12px 'Courier New', monospace; white-space: nowrap; }
	canvas { box-sizing: border-box; display: block; border: 3px inset #987fae; width: 100%; height: auto; background: #190f29; }
	.transport { background: #a898be; padding: 4px; }
	.track { flex: 1; min-width: 0; padding: 2px 5px; background: #21182c; border: 2px inset #9581a7; color: #bdfac6; font: 11px/1.3 'Courier New', monospace; }
	.track-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: bold; }
	.panel section { display: grid; gap: 5px; padding: 4px 5px 7px; }
	.panel section + section { border-top: 2px ridge #f0e2fd; }
	.panel label:has(input:not([type='range']), select, progress) { display: grid; min-width: 0; gap: 2px; }
	.captions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
	label { font-weight: bold; }
	output { color: #bdfac6; background: #292134; border: 1px inset #9b83b0; padding: 0 4px; font: bold 12px 'Courier New', monospace; }
	input, select, button { box-sizing: border-box; font: inherit; color: inherit; }
	input[type='file'], input[type='text'], select, button { min-height: 34px; padding: 3px 5px; }
	input[type='file'], input[type='text'], select, progress { width: 100%; min-width: 0; }
	input[type='file'], input[type='text'], select { background: #fbf8ff; border: 2px inset #dfd0ec; }
	input[type='file'] { font-size: 11px; }
	input::file-selector-button { border: 2px outset #f1e2fd; background: #dfcdf6; color: var(--ink); margin-right: 5px; padding: 2px 5px; }
	input[type='range'] { display: block; appearance: none; width: 100%; height: 25px; margin: 0; background: transparent; cursor: pointer; --track: linear-gradient(90deg, #934aa8 var(--fill), #bfb0d0 var(--fill)); }
	input[type='range']::-webkit-slider-runnable-track { box-sizing: border-box; height: 8px; border: 1px inset #b3a0c5; background: var(--track); }
	input[type='range']::-moz-range-track { box-sizing: border-box; height: 8px; border: 1px inset #b3a0c5; background: var(--track); }
	input[type='range']::-webkit-slider-thumb { appearance: none; box-sizing: border-box; width: 15px; height: 18px; margin-top: -6px; border: 2px outset #eadff8; border-radius: 0; background: repeating-linear-gradient(90deg, #daccf0 0 2px, #bba8d5 2px 4px); }
	input[type='range']::-moz-range-thumb { box-sizing: border-box; width: 15px; height: 18px; border: 2px outset #eadff8; border-radius: 0; background: repeating-linear-gradient(90deg, #daccf0 0 2px, #bba8d5 2px 4px); }
	.actions { display: flex; flex-wrap: wrap; gap: 4px; }
	button { border: 2px outset #f0e1fc; background: linear-gradient(#f9f0ff,#c7b5df); font-weight: bold; }
	button:not(:disabled), select { cursor: pointer; }
	button:not(:disabled):hover { background-color: #f8d7f0; }
	button:not(:disabled):active { border-style: inset; }
	.primary, .play { background: linear-gradient(#fbe3fb,#e3a9dc); }
	.play { min-width: 64px; }
	.classic { justify-self: start; }
	.change { white-space: nowrap; }
	button:disabled { color: #655b76; background: #d9cfe5; }
	.error { color: #8d1248; }
	progress { accent-color: #883099; }
	:focus-visible { outline: 2px solid #69178e; outline-offset: 2px; }
	.studio-heading:focus-visible { outline-color: #fff; }
	@media (max-width: 680px) {
		.browser { width: calc(100% - 16px); margin: 8px auto 16px; }
		.landing-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 6px; padding: 6px; }
		.noticeboard { grid-column: 1 / -1; grid-row: 2; display: flex; justify-content: space-between; flex-wrap: wrap; align-items: flex-start; gap: 6px; }
		.notice { flex: 1 1 210px; }
		.notice dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 7px; align-items: baseline; }
		.notice dd + dt { margin-top: 0; }
		.stickers { display: flex; flex-wrap: wrap; margin-top: 0; }
		.kira-stage { min-height: 0; aspect-ratio: .74; }
		.kira-stage img { width: 88%; }
		.kira-orbit { width: 92%; }
		.studio { grid-template-columns: minmax(0, 1fr); }
	}
	@media (max-width: 390px) {
		.browser-caption, .topbar { font-size: 11px; }
		.masthead { padding-block: 16px; }
		.news-strip { font-size: 10px; }
		.kira-card figcaption { gap: .1em; flex-wrap: wrap; font-size: 10px; }
		.drop-zone strong { font-size: 12px; }
		.drop-zone { min-height: 121px; }
		.steps { font-size: 11px; }
	}
	@media (max-width: 350px) {
		.track { order: 3; flex-basis: 100%; }
		.transport { flex-wrap: wrap; }
	}
</style>
