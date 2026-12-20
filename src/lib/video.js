import {
	AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output,
	canEncodeAudio, canEncodeVideo
} from 'mediabunny';
import { paintFrame, renderFrame } from './frames.js';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const AUDIO_BATCH_FRAMES = 6;
const MAX_OUTPUT_MIB = 512;

export async function exportMp4(buffer, settings, volume, signal, onProgress) {
	const videoConfig = { codec: 'avc', bitrate: 8_000_000 };
	const audioConfig = { codec: 'aac', bitrate: 192_000 };
	const estimatedBytes = buffer.duration * (videoConfig.bitrate + audioConfig.bitrate) / 8;
	if (estimatedBytes > MAX_OUTPUT_MIB * 1024 ** 2) {
		throw new Error(
			`The estimated MP4 exceeds the ${MAX_OUTPUT_MIB} MiB export limit (about 8:44 of output). ` +
			'Use a shorter track or choose a higher speed.'
		);
	}

	if (!globalThis.VideoEncoder || !globalThis.AudioEncoder) {
		throw new Error('MP4 export needs WebCodecs. Try a recent version of Chrome over HTTPS.');
	}

	if (!await canEncodeVideo(videoConfig.codec, {
		width: WIDTH, height: HEIGHT, frameRate: FPS, bitrate: videoConfig.bitrate
	})) {
		throw new Error('This browser cannot encode H.264 at 1080p. Try a recent version of Chrome.');
	}
	const { sampleRate, numberOfChannels } = buffer;
	const audioOptions = { sampleRate, numberOfChannels, bitrate: audioConfig.bitrate };
	if (!await canEncodeAudio('aac', audioOptions)) {
		if (!await canEncodeAudio('opus', audioOptions)) {
			throw new Error('This browser cannot encode AAC or Opus for this track.');
		}
		audioConfig.codec = 'opus';
	}
	signal.throwIfAborted();

	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const ctx = canvas.getContext('2d', { alpha: false });
	const video = new CanvasSource(canvas, videoConfig);
	const audio = new AudioSampleSource(audioConfig);
	const target = new BufferTarget();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
	output.addVideoTrack(video, { frameRate: FPS });
	output.addAudioTrack(audio);

	const channels = Array.from({ length: numberOfChannels }, (_, i) => buffer.getChannelData(i));
	const frameCount = Math.ceil(buffer.duration * FPS);
	const cancel = () => { void output.cancel(); };
	signal.addEventListener('abort', cancel, { once: true });

	try {
		await output.start();
		let nextYield = performance.now() + 16;
		let audioStart = 0;
		for (let frame = 0; frame < frameCount; frame++) {
			signal.throwIfAborted();
			if (frame % AUDIO_BATCH_FRAMES === 0) {
				const audioEnd = Math.min(buffer.length, Math.round((frame + AUDIO_BATCH_FRAMES) * sampleRate / FPS));
				const length = audioEnd - audioStart;
				if (length > 0) {
					const data = new Float32Array(length * numberOfChannels);
					for (let channel = 0; channel < numberOfChannels; channel++) {
						for (let i = 0; i < length; i++) {
							data[channel * length + i] = channels[channel][audioStart + i] * volume;
						}
					}
					const sample = new AudioSample({
						data, format: 'f32-planar', numberOfChannels, sampleRate, timestamp: audioStart / sampleRate
					});
					try {
						await audio.add(sample);
					} finally {
						sample.close();
					}
					audioStart = audioEnd;
				}
			}
			const time = frame / FPS;
			paintFrame(ctx, renderFrame(buffer, time, settings));
			// MediaBunny's add promises wait on the encoder queues and the muxer.
			await video.add(time, 1 / FPS);
			if (performance.now() >= nextYield) {
				onProgress(Math.min(99, Math.floor(100 * (frame + 1) / frameCount)));
				await (globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0)));
				nextYield = performance.now() + 16;
			}
		}
		onProgress(99);
		await output.finalize();
		signal.throwIfAborted();
		return new Blob([target.buffer], { type: 'video/mp4' });
	} finally {
		signal.removeEventListener('abort', cancel);
		if (output.state !== 'finalized') await output.cancel();
	}
}
