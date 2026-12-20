import { FifoSampleBuffer, Stretch } from '@soundtouchjs/core';

export function processAudio(channels, sampleRate, speed, semitones) {
	const pitch = 2 ** (semitones / 12);
	const tempo = speed / pitch;
	const length = Math.ceil(channels[0].length / speed);
	if (speed === 1 && pitch === 1) return channels;

	if (Math.abs(tempo - 1) < 1e-8) return resample(channels, pitch, length);
	if (pitch === 1) return stretchAudio(channels, sampleRate, tempo, length);

	const stretched = stretchAudio(channels, sampleRate, tempo, Math.ceil(channels[0].length / tempo));
	return resample(stretched, pitch, length);
}

const RADIUS = 4;
const TAPS = 2 * RADIUS;
const PHASES = 1024;
const sinc = (x) => x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);

// Tabulate the Lanczos weights once so long tracks don't need trig per output sample.
const weights = new Float64Array((PHASES + 1) * TAPS);
for (let phase = 0; phase <= PHASES; phase++) {
	const offset = phase * TAPS;
	let sum = 0;
	for (let tap = 0; tap < TAPS; tap++) {
		const distance = phase / PHASES + RADIUS - 1 - tap;
		const weight = sinc(distance) * sinc(distance / RADIUS);
		weights[offset + tap] = weight;
		sum += weight;
	}
	for (let tap = 0; tap < TAPS; tap++) weights[offset + tap] /= sum;
}

function resample(channels, pitch, length) {
	return channels.map((channel) => {
		const result = new Float32Array(length);
		const last = channel.length - 1;
		for (let frame = 0; frame < length; frame++) {
			const position = frame * pitch;
			const center = Math.floor(position);
			const first = center - RADIUS + 1;
			const offset = Math.round((position - center) * PHASES) * TAPS;
			let value = 0;
			for (let tap = 0; tap < TAPS; tap++) {
				const index = Math.min(last, Math.max(0, first + tap));
				value += channel[index] * weights[offset + tap];
			}
			result[frame] = value;
		}
		return result;
	});
}

function stretchAudio(channels, sampleRate, tempo, length) {
	const input = new FifoSampleBuffer();
	const output = new FifoSampleBuffer();
	const stretch = new Stretch({ sampleRate });
	stretch.tempo = tempo;
	stretch.inputBuffer = input;
	stretch.outputBuffer = output;

	const [left, right = left] = channels;
	const rendered = channels.map(() => new Float32Array(length));
	const blockSize = 4096;
	const block = new Float32Array(blockSize * 2);
	let written = 0;
	// Feed silence past EOF to flush the stretch stage's lookahead, then cap to the target length.
	for (let offset = 0; written < length && offset < left.length + sampleRate; offset += blockSize) {
		for (let i = 0; i < blockSize; i++) {
			block[2 * i] = left[offset + i] ?? 0;
			block[2 * i + 1] = right[offset + i] ?? 0;
		}
		input.putSamples(block);
		stretch.process();

		while (output.frameCount && written < length) {
			const read = Math.min(output.frameCount, blockSize, length - written);
			output.receiveSamples(block, read);
			for (let channel = 0; channel < rendered.length; channel++) {
				for (let i = 0; i < read; i++) rendered[channel][written + i] = block[2 * i + channel];
			}
			written += read;
		}
	}
	return rendered;
}
