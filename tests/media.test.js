import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav } from '../src/lib/audio.js';
import { paintFrame, renderFrame } from '../src/lib/frames.js';
import { processAudio } from '../src/lib/process-audio.js';
import { exportMp4 } from '../src/lib/video.js';

const sampleRate = 48000;
const tones = Float32Array.from({ length: 2 * sampleRate }, (_, i) =>
	0.5 * Math.sin(2 * Math.PI * (i < sampleRate ? 440 : 660) * i / sampleRate)
);

function frequency(samples, start, end) {
	let first;
	let last;
	let crossings = 0;
	for (let i = Math.round(start * sampleRate); i < Math.round(end * sampleRate); i++) {
		if (samples[i - 1] <= 0 && samples[i] > 0) {
			last = i - samples[i] / (samples[i] - samples[i - 1]);
			first ??= last;
			crossings++;
		}
	}
	return (crossings - 1) * sampleRate / (last - first);
}

function assertAudio(samples, speed, semitones) {
	const pitch = 2 ** (semitones / 12);
	const midpoint = 1 / speed;
	const length = Math.ceil(tones.length / speed);
	assert.equal(samples.length, length);
	assert.ok(Math.abs(frequency(samples, 0.2, 0.4) - 440 * pitch) < 3, 'first tone pitch');

	let transition;
	for (let time = midpoint - 0.15; time <= midpoint + 0.15; time += 0.01) {
		if (frequency(samples, time - 0.012, time + 0.012) > 550 * pitch) {
			transition = time;
			break;
		}
	}
	assert.ok(Math.abs(transition - midpoint) < 0.075, `tone change at ${transition}s, expected ${midpoint}s`);
	assert.ok(Math.abs(frequency(samples, midpoint + 0.1, midpoint + 0.2) - 660 * pitch) < 3, 'second tone pitch');

	const tail = samples.subarray(Math.floor(length * 0.95));
	const rms = Math.sqrt(tail.reduce((energy, sample) => energy + sample ** 2, 0) / tail.length);
	assert.ok(rms > 0.24, `last 5% RMS ${rms.toFixed(3)}, expected audible tone through the tail`);
}

test('changing speed shortens the track without changing pitch', () => {
	const [rendered] = processAudio([tones], sampleRate, 1.5, 0);
	assertAudio(rendered, 1.5, 0);
});

test('changing pitch up or down preserves track length', () => {
	for (const semitones of [-12, 12]) {
		const [rendered] = processAudio([tones], sampleRate, 1, semitones);
		assertAudio(rendered, 1, semitones);
	}
});

test('classic nightcore raises pitch and tempo by the same factor', () => {
	const speed = 1.25;
	const semitones = 12 * Math.log2(speed);
	const [rendered] = processAudio([tones], sampleRate, speed, semitones);
	assertAudio(rendered, speed, semitones);
});

test('combined speed and pitch changes keep opposing stereo channels separate', () => {
	const [left, right] = processAudio([tones, tones.map((sample) => -sample)], sampleRate, 1.32, 7);
	assertAudio(left, 1.32, 7);
	assert.equal(right.length, left.length);
	assert.ok(left.every((sample, i) => Math.abs(sample + right[i]) < 1e-6));
});

test('classic resampling does not spike at former 4096-frame boundaries', () => {
	const speed = 1.25;
	const tone = Float32Array.from({ length: 2 * sampleRate }, (_, i) => Math.sin(2 * Math.PI * 10000 * i / sampleRate));
	const [rendered] = processAudio([tone], sampleRate, speed, 12 * Math.log2(speed));
	const angle = 2 * Math.PI * 12500 / sampleRate;
	const nearEdge = (i) => Math.abs(i * speed - Math.round(i * speed / 4096) * 4096) < 4;
	let sine = 0;
	let cosine = 0;
	// Fit only the interior phase so a fixed delay is not mistaken for an edge artifact.
	for (let i = 8; i < rendered.length - 8; i++) {
		if (nearEdge(i)) continue;
		sine += rendered[i] * Math.sin(angle * i);
		cosine += rendered[i] * Math.cos(angle * i);
	}
	const phase = Math.atan2(cosine, sine);
	const edgeErrors = [];
	const interiorErrors = [];
	for (let i = 8; i < rendered.length - 8; i++) {
		const errors = nearEdge(i) ? edgeErrors : interiorErrors;
		errors.push((rendered[i] - Math.sin(angle * i + phase)) ** 2);
	}
	const rms = (errors) => Math.sqrt(errors.reduce((sum, error) => sum + error, 0) / errors.length);
	const edgeRms = rms(edgeErrors);
	const interiorRms = rms(interiorErrors);
	assert.ok(edgeRms < 0.008 && edgeRms - interiorRms < 0.002, `edge RMS ${edgeRms}, interior RMS ${interiorRms}`);
});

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
	const still = renderFrame(buffer, 0.75, { ...settings, pulseIntensity: 0 });
	const low = renderFrame(buffer, 0.75, { ...settings, pulseIntensity: 0.015 });
	const high = renderFrame(buffer, 0.75, { ...settings, pulseIntensity: 0.07 });
	assert.ok(still.zoom < low.zoom && low.zoom < bass.zoom && bass.zoom < high.zoom);
	assert.ok(Math.abs((high.zoom - 1) - 2 * (bass.zoom - 1)) < 1e-12);
	assert.equal(still.zoom, 1);
	assert.deepEqual(still.bands, bass.bands);
	assert.deepEqual(still.waveform, bass.waveform);
	assert.ok(Math.max(...bass.bands) > 0.5);
	assert.deepEqual(renderFrame(buffer, 0.75, settings), bass);
});

test('corner icon can be changed or hidden without changing the frame', () => {
	const paths = [];
	const ctx = new Proxy({
		canvas: { width: 1280, height: 720 },
		createLinearGradient: () => ({ addColorStop() {} }),
		bezierCurveTo() { paths.push('heart'); },
		closePath() { paths.push('polygon'); },
		ellipse() { paths.push('note'); }
	}, {
		get: (target, key) => target[key] ?? (() => {})
	});
	const frame = renderFrame(null, 0, { style: 'bars' });
	for (const [icon, expected] of [
		[undefined, ['heart', 'heart', 'heart', 'heart']],
		['star', ['polygon']],
		['note', ['note', 'polygon']],
		['off', []]
	]) {
		paths.length = 0;
		paintFrame(ctx, { ...frame, cornerIcon: icon });
		assert.deepEqual(paths, expected);
	}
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
