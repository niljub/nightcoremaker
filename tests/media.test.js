import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav } from '../src/lib/audio.js';
import { paintFrame, renderFrame } from '../src/lib/frames.js';
import { exportMp4 } from '../src/lib/video.js';

test('WAV has the rendered stereo frame count and interleaved PCM samples', () => {
	const channels = [new Float32Array([1, 0]), new Float32Array([-1, 0.25])];
	const bytes = encodeWav({
		length: 2,
		numberOfChannels: 2,
		sampleRate: 48000,
		getChannelData: (i) => channels[i]
	}, 0.5);
	const view = new DataView(bytes);
	assert.equal(Buffer.from(bytes).toString('ascii', 0, 4), 'RIFF');
	assert.equal(Buffer.from(bytes).toString('ascii', 8, 12), 'WAVE');
	assert.equal(view.getUint16(22, true), 2);
	assert.equal(view.getUint32(24, true), 48000);
	assert.equal(view.getUint32(40, true), 8);
	assert.equal(bytes.byteLength, 52);
	assert.deepEqual([44, 46, 48, 50].map((offset) => view.getInt16(offset, true)), [
		16384, -16384, 0, 4096
	]);
});

test('frames are repeatable and react to bass without mixing opposing channels to silence', () => {
	const sampleRate = 48000;
	const left = Float32Array.from({ length: sampleRate }, (_, i) =>
		i < sampleRate / 2 ? 0 : 0.5 * Math.sin(2 * Math.PI * 80 * i / sampleRate)
	);
	const channels = [left, left.map((sample) => -sample)];
	const buffer = {
		duration: 1,
		sampleRate,
		numberOfChannels: 2,
		getChannelData: (i) => channels[i]
	};
	const settings = { style: 'bars' };
	const bass = renderFrame(buffer, 0.75, settings);
	const quiet = renderFrame(buffer, 0.25, settings);
	assert.equal(quiet.zoom, 1);
	assert.equal(Math.max(...quiet.bands), 0);
	assert.equal(bass.progress, 0.75);
	assert.ok(bass.zoom > 1);
	assert.ok(Math.max(...bass.bands) > 0.5);
	assert.deepEqual(renderFrame(buffer, 0.75, settings), bass);
});

test('caption fitting is reused across frames and refreshed when the title changes', () => {
	let measurements = 0;
	const captions = [];
	const ctx = new Proxy({
		canvas: { width: 1920, height: 1080 },
		createLinearGradient: () => ({ addColorStop() {} }),
		measureText(text) {
			measurements++;
			return { width: text.length * Number.parseInt(this.font.split(' ')[1], 10) };
		},
		fillText(text) { captions.push([text, this.font]); }
	}, {
		get: (target, key) => target[key] ?? (() => {})
	});

	const frame = renderFrame(null, 0, { artist: 'Artist', title: 'Long title '.repeat(30) });
	paintFrame(ctx, frame);
	const firstMeasurements = measurements;
	assert.match(captions[1][0], /…$/);
	paintFrame(ctx, frame);
	assert.deepEqual(captions.slice(2), captions.slice(0, 2));
	assert.equal(measurements, firstMeasurements);

	paintFrame(ctx, { ...frame, title: 'New title' });
	assert.equal(captions.at(-1)[0], 'NEW TITLE');
	assert.equal(measurements, firstMeasurements + 1);
});

test('MP4 export rejects an oversized estimate before touching browser encoders', async () => {
	await assert.rejects(exportMp4({ duration: 9 * 60 }), /estimated MP4 exceeds the 512 MiB/);
});
