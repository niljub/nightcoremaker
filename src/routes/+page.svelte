<script>
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	const kiraArt = base + '/kira-cel.svg';
	import { encodeWav, renderAudio } from '$lib/audio.js';
	import { DEFAULT_PULSE_INTENSITY, paintFrame, renderFrame } from '$lib/frames.js';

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
	let cornerIcon = $state('heart');
	let pulseIntensity = $state(DEFAULT_PULSE_INTENSITY);
	let preparing = $state(false);
	let playing = $state(false);
	let audioError = $state('');
	let imageError = $state('');
	let exportError = $state('');
	let exportProgress = $state(null);
	let studioOpen = $state(false);
	let dragging = $state(false);
	let audioInput;
	let imageInput = $state();
	let imageName = $state('');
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
	let position = $state(0);
	let playhead = $state(0);
	let scrubPointer = null;
	let scrubAudio = null;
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

	function formatTime(seconds) {
		const whole = Math.max(0, Math.floor(seconds));
		const hours = Math.floor(whole / 3600);
		const minutes = Math.floor(whole / 60) % 60;
		const secs = String(whole % 60).padStart(2, '0');
		return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
	}

	function seekTo(seconds) {
		if (!audio || !Number.isFinite(seconds)) return;
		const resume = Boolean(source);
		stopPlayback();
		position = Math.max(0, Math.min(seconds, audio.duration));
		playhead = position;
		if (resume && position < audio.duration) startPlayback();
	}

	function skipBy(seconds) {
		seekTo(currentTime() + seconds);
	}

	function beginScrub(event) {
		if (!audio || event.button !== 0 || !event.isPrimary) return;
		scrubPointer = event.pointerId;
		scrubAudio = source ? audio : null;
		stopPlayback();
	}

	function endScrub(event) {
		if (scrubPointer !== event.pointerId) return;
		scrubPointer = null;
		if (scrubAudio && scrubAudio === audio && !source && position < audio.duration) startPlayback();
		scrubAudio = null;
	}

	function timelineKeys(event) {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		skipBy(event.key === 'ArrowLeft' ? -5 : 5);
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
		const input = event.currentTarget;
		const file = input.files[0];
		input.value = '';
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
				imageName = file.name;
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

	function visualSettings() {
		return { artist, title, style, cornerIcon, pulseIntensity };
	}

	async function downloadMp4() {
		const buffer = audio;
		const settings = visualSettings();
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
		const settings = { ...visualSettings(), image };
		const animate = playing;
		let frame;
		function draw() {
			const latency = animate ? (context.outputLatency ?? context.baseLatency ?? 0) : 0;
			const time = Math.min(buffer?.duration ?? 0, Math.max(position, currentTime() - latency));
			playhead = animate ? Math.floor(time * 10) / 10 : time;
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
	<title>Nightcore Maker</title>
	<meta name="description" content="Adjust a track’s speed and pitch, then export WAV or 1080p MP4. Files stay on your device." />
</svelte:head>

<svelte:window ondragover={dragAudio} ondrop={dropAudio} onpointerup={endScrub} onpointercancel={endScrub} />

<div class="browser">
<header class="site-header">
	<div class="browser-caption"><span><b aria-hidden="true">♫</b> Nightcore Maker</span><span class="window-lights" aria-hidden="true"><i>_</i><i>□</i><i>×</i></span></div>
</header>

<main class="shell">
	<input type="file" accept="audio/*,.mp3,.wav" bind:this={audioInput} onchange={chooseAudio} hidden />
	{#if !studioOpen}
		<section class="welcome" aria-labelledby="welcome-title">
			<div class="masthead">
				<h1 id="welcome-title">Nightcore <span>Maker</span></h1>
			</div>
			<div class="landing-grid">
				<aside class="noticeboard" aria-label="About the site">
					<div class="notice">
						<h2 class="panel-title">File info</h2>
						<dl>
							<dt>AUDIO INPUT</dt>
							<dd><strong>MP3 / M4A (AAC)</strong> for compressed audio; <strong>WAV / FLAC</strong> for lossless audio. Support depends on your browser.</dd>
							<dt>IMAGE INPUT</dt>
							<dd><strong>PNG / JPG / WebP</strong> for an optional video background.</dd>
							<dt>WAV EXPORT</dt>
							<dd>Your remix as uncompressed audio. No image or visualizer.</dd>
							<dt>MP4 EXPORT</dt>
							<dd>1080p video with your remix, visualizer, and any background image. Requires a browser with H.264 encoding.</dd>
						</dl>
						<p class="file-privacy">Files stay on your device.</p>
					</div>
					<div class="stickers" aria-label="Site badges">
						<span class="microbadge badge-audio"><b>♫</b><span>HEADPHONES<br />RECOMMENDED</span></span>
					</div>
				</aside>
				<figure class="kira-card">
					<div class="kira-stage">
						<span class="kira-orbit" aria-hidden="true"></span>
						<span class="spark spark-one" aria-hidden="true">✦</span>
						<span class="spark spark-two" aria-hidden="true">✶</span>
						<span class="spark spark-three" aria-hidden="true">✧</span>
						<img src={kiraArt} alt="Kira, a purple-haired DJ in silver headphones, holding a pastel CD" width="580" height="860" fetchpriority="high" />
					</div>
				</figure>
				<div class="welcome-inner">
					<div class="load-bay">
						<h2 class="panel-title">Open a track</h2>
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
							<span id="drop-hint">MP3, WAV and other audio</span>
						</button>
						<p role="status">{preparing ? 'Preparing audio…' : ''}</p>
						{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
					</div>
					<section class="how-it-works" aria-labelledby="how-title">
						<h2 class="panel-title" id="how-title">How it works</h2>
						<ol>
							<li><strong>Open a track.</strong> Drop an MP3 or WAV, or choose a file.</li>
							<li><strong>Set the sound.</strong> Adjust speed and pitch, or use <em>Classic nightcore</em> to match pitch to speed.</li>
							<li><strong>Save it.</strong> Download WAV for audio, or add a background and export a 1080p MP4.</li>
						</ol>
					</section>
				</div>
			</div>
		</section>
	{:else}
		<div class="studio-banner">
			<h1 class="studio-heading" bind:this={studioHeading} tabindex="-1">Track editor</h1>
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
				<div class="player-controls" role="group" aria-label="Preview playback controls">
					<div class="timeline">
						<div class="timeline-rail" aria-hidden="true">
							<span style:width={`${audio ? playhead / audio.duration * 100 : 0}%`}></span>
						</div>
						<input
							type="range"
							min="0"
							max={audio?.duration ?? 0}
							step="any"
							value={playhead}
							disabled={!audio}
							aria-label="Seek preview"
							aria-valuetext={`${formatTime(playhead)} of ${formatTime(audio?.duration ?? 0)}`}
							onpointerdown={beginScrub}
							oninput={(event) => seekTo(event.currentTarget.valueAsNumber)}
							onkeydown={timelineKeys}
						/>
					</div>
					<div class="player-actions">
						<button disabled={!audio} aria-label="Back 5 seconds" title="Back 5 seconds" onclick={() => skipBy(-5)}>
							<span aria-hidden="true">↶ 5</span>
						</button>
						<button class="play" disabled={!audio || (preparing && !playing)} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onclick={togglePlayback}>
							<span aria-hidden="true">{playing ? 'Ⅱ' : '▸'}</span>
						</button>
						<button disabled={!audio} aria-label="Forward 5 seconds" title="Forward 5 seconds" onclick={() => skipBy(5)}>
							<span aria-hidden="true">5 ↷</span>
						</button>
						<span class="player-time" aria-hidden="true">{formatTime(playhead)} / {formatTime(audio?.duration ?? 0)}</span>
					</div>
				</div>
				<p class="track" role="status">{preparing ? 'Preparing audio…' : audio ? 'Track ready' : 'Choose another audio file'}</p>
				<label class="preview-option">
					Visualizer style
					<select bind:value={style}>
						<option value="bars">Bars</option>
						<option value="circle">Circle</option>
						<option value="waveform">Waveform</option>
					</select>
				</label>
				<label class="preview-option">
					Corner icon
					<select bind:value={cornerIcon}>
						<option value="heart">Heart</option>
						<option value="star">Star</option>
						<option value="note">Music note</option>
						<option value="off">Off</option>
					</select>
				</label>
				<label class="preview-option">
					Background pulse
					<select bind:value={pulseIntensity}>
						<option value={0}>Disabled</option>
						<option value={0.015}>Low</option>
						<option value={DEFAULT_PULSE_INTENSITY}>Medium</option>
						<option value={0.07}>High</option>
					</select>
				</label>
				{#if audioError}<p class="error" role="alert">{audioError}</p>{/if}
			</section>

			<aside class="card panel" aria-label="Studio controls">
				<section aria-labelledby="sources-title">
					<h2 id="sources-title"><span aria-hidden="true">01 /</span> Sources</h2>
					<div class="source-field">
						<strong>Audio source</strong>
						<div class="source-row">
							<span class="source-name track-name" title={fileStem}>{fileStem || 'No audio selected'}</span>
							<button class="change" onclick={() => audioInput.click()}>Change song</button>
						</div>
					</div>
					<div class="source-field">
						<strong>Background image</strong>
						<input type="file" accept="image/*" bind:this={imageInput} onchange={loadImage} hidden />
						<div class="source-row">
							<span class="source-name" title={imageName}>{imageName || 'No image selected'}</span>
							<button class="change" onclick={() => imageInput.click()}>{imageName ? 'Change image' : 'Choose image'}</button>
						</div>
					</div>
					{#if imageError}<p class="error" role="alert">{imageError}</p>{/if}
					<div class="captions">
						<label>Artist <input type="text" bind:value={artist} /></label>
						<label>Title <input type="text" bind:value={title} /></label>
					</div>
				</section>

				<section aria-labelledby="sound-title">
					<h2 id="sound-title"><span aria-hidden="true">02 /</span> Sound</h2>
					<div class="slider">
						<div><label for="speed">Speed</label> <output for="speed">{rate.toFixed(2)}×</output></div>
						<input
							id="speed"
							type="range"
							min="1"
							max="1.5"
							step="0.01"
							value={rate}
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
							oninput={(event) => {
								volume = event.currentTarget.valueAsNumber;
								if (gain) gain.gain.value = volume / 100;
							}}
						/>
					</div>
				</section>

				<section aria-labelledby="export-title">
					<h2 id="export-title"><span aria-hidden="true">03 /</span> Export</h2>
					<div class="actions">
						<button class="primary" disabled={!audio || preparing || exportProgress !== null} onclick={downloadMp4}>
							Export MP4 · 1080p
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
		<p><span class="footer-badge" aria-hidden="true">♫</span> Nightcore Maker by <a href="https://github.com/niljub">niljub</a> · <a href="https://github.com/niljub/nightcoremaker">GitHub</a></p>
		<p>Audio by <a href="https://github.com/cutterbl/SoundTouchJS">SoundTouchJS Core</a> · <a href="https://www.mozilla.org/MPL/2.0/">MPL-2.0</a> · <a href="https://www.npmjs.com/package/@soundtouchjs/core/v/2.1.1">Source</a></p>
	</div>
</footer>
</div>

<style>
	:global(body) {
		--ink: #190e3c;
		--bevel: #55416d;
		--chrome: #d7cded;
		--titlebar: #582279;
		--stars: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='61' height='49' viewBox='0 0 61 49'%3E%3Cpath fill='%237954a7' d='M4 8h1v1H4zm32 26h1v1h-1zm15-27h1v1h-1zM14 39h1v1h-1z'/%3E%3Cpath fill='%23be9de4' d='M21 19h1v1h-1zm29 18h1v1h-1z'/%3E%3Cpath fill='%23d1b3f4' d='M7 25h1v2h2v1H8v2H7v-2H5v-1h2z'/%3E%3C/svg%3E");
		margin: 0;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 100vh;
		min-height: 100dvh;
		padding-block: 24px;
		background-color: #1d0f3f;
		background-image: var(--stars);
		color: var(--ink);
		font: 13px/1.45 Verdana, Geneva, sans-serif;
	}
	.browser {
		box-sizing: border-box;
		width: min(950px, calc(100% - 32px));
		flex: none;
		margin: auto;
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
	.footer-content { display: flex; align-items: center; justify-content: space-between; gap: .45rem 1rem; padding: 5px 7px; }
	main.shell { border: 2px inset #dfd1f6; background: #ede5fa; }
	.masthead {
		padding: 22px 10px 24px;
		text-align: center;
		color: #fff;
		background-color: #41236f;
		background-image: var(--stars);
	}
	.masthead h1 { font: italic 900 clamp(2.35rem, 6.5vw, 4.65rem)/1 'Arial Black', Arial, sans-serif; letter-spacing: -.055em; margin: .2em 0; color: #fff9ff; -webkit-text-stroke: 1px #662c9a; text-shadow: 2px 2px #632b9a, 4px 4px #271047; }
	.masthead h1 span { color: #ffafe7; }
	.landing-grid { display: grid; grid-template-columns: minmax(148px, .64fr) minmax(0, 1.35fr) minmax(0, 1fr); align-items: start; gap: 9px; padding: 10px; background: #e8def6; }
	.notice, .kira-card, .load-bay, .how-it-works { border: 1px solid var(--bevel); background: #f9f3ff; box-shadow: 2px 2px #c5b3e1; min-width: 0; }
	.panel-title { display: flex; justify-content: space-between; align-items: center; gap: .25em; font-size: 12px; padding: 4px 6px; }
	.notice dl { padding: .5em; }
	.notice dt { font: bold 11px 'Courier New', monospace; color: #654288; }
	.notice dd { font-size: 11px; }
	.notice dd + dt { margin-top: .6em; }
	.file-privacy { border-top: 1px solid #d5c4ed; padding: 4px 6px; font-size: 11px; }
	.stickers { display: grid; justify-items: start; gap: 6px; margin-top: 12px; }
	.microbadge { box-sizing: border-box; display: inline-flex; align-items: stretch; width: 88px; height: 31px; border: 2px ridge #ecdaff; color: white; font: bold 8px/1.02 'Courier New', monospace; }
	.microbadge > * { display: grid; place-content: center; padding: 1px 3px; }
	.microbadge b { flex: none; font-size: 10px; }
	.badge-audio { background: #36174f; }
	.badge-audio b { background: #ec9fcd; color: #321143; font-size: 15px; }
	.kira-stage { position: relative; display: grid; place-items: center; isolation: isolate; overflow: hidden; min-height: 335px; background: #39215f var(--stars); }
	.kira-orbit { position: absolute; z-index: -1; width: 81%; aspect-ratio: 1; border-radius: 50%; border: 1px solid #f6dbff; background: #cabbef url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Cpath fill='%23efd2ed' d='M50 50 0 0h100z'/%3E%3Cpath fill='%23a7d9de' d='M50 50 100 0v100z'/%3E%3Cpath fill='%23f8d4a9' d='M50 50 100 100H0z'/%3E%3Ccircle cx='50' cy='50' r='46' fill='none' stroke='%23ffffff' stroke-width='.35'/%3E%3Ccircle cx='50' cy='50' r='41' fill='none' stroke='%23ffffff' stroke-width='.35'/%3E%3Ccircle cx='50' cy='50' r='8' fill='%2339215f' stroke='%23ffffff' stroke-width='.7'/%3E%3C/svg%3E") center / cover; box-shadow: 0 0 0 4px #604582; }
	.kira-stage img { display: block; position: relative; width: min(69%, 244px); height: auto; filter: drop-shadow(4px 3px 0 #361b66); }
	.spark { position: absolute; color: #ffeffe; font-size: 1.6rem; text-shadow: 2px 2px #9f48af; }
	.spark-one { inset: 11% 13% auto auto; }
	.spark-two { inset: auto auto 15% 11%; color: #d4fffc; }
	.spark-three { inset: 24% auto auto 11%; font-size: 1.05rem; }
	.drop-zone { display: flex; width: calc(100% - 14px); margin: 7px; min-height: 154px; flex-direction: column; justify-content: center; align-items: center; gap: 5px; background: #f3e7fc; border: 1px dashed #8353a2; }
	.drop-zone > * { pointer-events: none; }
	.drop-zone.dragging, .drop-zone:hover { background: #fbe0fa; border-color: #922668; }
	.drop-icon { display: grid; place-items: center; width: 34px; height: 32px; border: 2px outset #f7e8ff; color: #4e256d; background: #ddc9f3; }
	.drop-zone strong { font-size: 15px; }
	.browse { display: inline-block; padding: 3px 8px; background: #e4d3f3; border: 2px outset #e4caf7; color: #381e93; text-decoration: underline; }
	#drop-hint { font-size: 10px; }
	.how-it-works { margin-top: 9px; }
	.how-it-works ol { margin: 0; padding: 7px 8px 8px 25px; font-size: 11px; }
	.how-it-works li + li { margin-top: 5px; }
	.how-it-works li::marker { color: #582279; font: bold 11px 'Courier New', monospace; }
	.load-bay > p:not(:empty) { padding: 0 7px 7px; }
	.site-footer { font: 11px/1.35 Tahoma, sans-serif; }
	.footer-content { flex-wrap: wrap; }
	.footer-badge { font-weight: bold; color: #541d78; }

	/* Studio: player skin with a recessed display and physical-looking controls. */
	.studio-banner { display: flex; justify-content: space-between; align-items: center; gap: .45rem; background: var(--titlebar); padding: 4px 7px; color: #fff; }
	.studio-heading { font-size: 17px; background: none; }
	.studio { display: grid; grid-template-columns: minmax(0, 1fr) minmax(225px, .62fr); gap: 8px; align-items: start; padding: 7px; background: #b6a8cb; }
	.card { min-width: 0; border: 2px outset #cfbfe2; background: #ddd2eb; }
	.preview { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; padding: 4px; }
	.preview-heading, .panel h2 { box-sizing: border-box; display: flex; align-items: center; min-height: 28px; font-size: 13px; line-height: 1.2; padding: 3px 5px; }
	.preview-heading h2 { font: inherit; }
	.preview-heading, .slider > div { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
	.badge { color: #fff; font: 12px 'Courier New', monospace; white-space: nowrap; }
	canvas { box-sizing: border-box; display: block; border: 3px inset #987fae; width: 100%; height: auto; background: #190f29; }
	.player-controls { box-sizing: border-box; border: 2px inset #987fae; background: #1d112e; color: #fff; padding: 0 7px 5px; }
	.player-actions { display: flex; align-items: center; gap: 4px; }
	.player-controls button { min-width: 42px; min-height: 34px; padding: 2px 6px; border: 1px outset #aa88bb; background: #372148; color: #fff; font-size: 15px; }
	.player-controls .play { min-width: 42px; background: #f1b6df; color: #1d112e; }
	.player-controls button:not(:disabled):hover { background: #56366e; color: #fff; }
	.player-controls button:disabled { opacity: .48; }
	.player-time { margin-inline-start: auto; white-space: nowrap; font: bold 11px 'Courier New', monospace; }
	.timeline { position: relative; display: grid; align-items: center; }
	.timeline-rail { grid-area: 1 / 1; height: 4px; margin-inline: 5px; background: #8d799e; }
	.timeline-rail span { display: block; height: 100%; background: #ffa9de; }
	.timeline input[type='range'] { grid-area: 1 / 1; position: relative; height: 20px; }
	.timeline input[type='range']::-webkit-slider-runnable-track { height: 4px; border: 0; background: transparent; }
	.timeline input[type='range']::-moz-range-track { height: 4px; border: 0; background: transparent; }
	.timeline input[type='range']::-webkit-slider-thumb { width: 10px; height: 10px; margin-top: -3px; border: 0; background: #ffa9de; }
	.timeline input[type='range']::-moz-range-thumb { width: 10px; height: 10px; border: 0; background: #ffa9de; }
	.player-controls :focus-visible { outline-color: #ffcdf0; outline-offset: -1px; }
	.track { min-width: 0; padding: 2px 5px; background: #21182c; border: 2px inset #9581a7; color: #bdfac6; font: 11px/1.3 'Courier New', monospace; }

	.preview-option { display: grid; grid-template-columns: 8.75rem minmax(0, 1fr); gap: 8px; align-items: center; padding: 2px 4px; }
	.source-field { display: grid; min-width: 0; gap: 2px; }
	.source-row { display: grid; grid-template-columns: minmax(0, 1fr) 8.15rem; align-items: stretch; gap: 5px; }
	.source-name { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; align-content: center; padding: 3px 5px; border: 2px inset #dfd0ec; background: #fbf8ff; font: 11px/1.3 'Courier New', monospace; }
	.panel section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; padding: 4px 4px 7px; }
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
	input[type='range'] { display: block; appearance: none; width: 100%; height: 25px; margin: 0; background: transparent; cursor: pointer; }
	input[type='range']::-webkit-slider-runnable-track { box-sizing: border-box; height: 8px; border: 1px inset #b3a0c5; background: #9e8ab7; }
	input[type='range']::-moz-range-track { box-sizing: border-box; height: 8px; border: 1px inset #b3a0c5; background: #9e8ab7; }
	input[type='range']::-webkit-slider-thumb { appearance: none; box-sizing: border-box; width: 15px; height: 18px; margin-top: -6px; border: 2px outset #eadff8; border-radius: 0; background: #dac8ec; }
	input[type='range']::-moz-range-thumb { box-sizing: border-box; width: 15px; height: 18px; border: 2px outset #eadff8; border-radius: 0; background: #dac8ec; }
	.actions { display: flex; flex-wrap: wrap; gap: 4px; }
	button { border: 2px outset #f0e1fc; background: #e4d5f3; font-weight: bold; }
	button:not(:disabled), select { cursor: pointer; }
	button:not(:disabled):hover { background-color: #f8d7f0; }
	.drop-zone:hover, .drop-zone.dragging { background-color: #fbe0fa; }
	button:not(:disabled):active { border-style: inset; }
	.primary { background: #f1b6df; }
	.classic { justify-self: start; }
	.change { white-space: nowrap; }
	button:disabled { color: #655b76; background: #d9cfe5; }
	.error { color: #8d1248; }
	progress { accent-color: #883099; }
	:focus-visible { outline: 2px solid #69178e; outline-offset: 2px; }
	.studio-heading:focus-visible { outline-color: #fff; }
	@media (min-width: 681px) {
		.welcome-inner { display: flex; flex-direction: column; align-self: stretch; justify-content: space-between; min-width: 0; }
		.studio { align-items: stretch; }
		.preview { align-content: start; }
		.panel { display: flex; flex-direction: column; }
		.panel section[aria-labelledby='sound-title'] { flex: 1; align-content: space-between; }
	}
	@media (max-width: 680px) {
		:global(body) { padding-block: 8px; }
		.browser { width: calc(100% - 16px); }
		.landing-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 6px; padding: 6px; }
		.welcome-inner { display: contents; }
		.how-it-works { grid-column: 1 / -1; grid-row: 2; margin-top: 0; }
		.noticeboard { grid-column: 1 / -1; grid-row: 3; display: flex; justify-content: space-between; flex-wrap: wrap; align-items: flex-start; gap: 6px; }
		.notice { flex: 1 1 210px; }
		.notice dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px 8px; align-items: baseline; }
		.notice dd + dt { margin-top: 0; }
		.stickers { display: flex; flex-wrap: wrap; margin-top: 0; }
		.kira-stage { min-height: 0; aspect-ratio: .74; }
		.kira-stage img { width: 88%; }
		.kira-orbit { width: 92%; }
		.studio { grid-template-columns: minmax(0, 1fr); }
	}
	@media (max-width: 390px) {
		.browser-caption { font-size: 11px; }
		.masthead { padding-block: 16px; }
		.preview-option { grid-template-columns: 8rem minmax(0, 1fr); }
		.drop-zone strong { font-size: 12px; }
		.drop-zone { min-height: 121px; }
	}
</style>
