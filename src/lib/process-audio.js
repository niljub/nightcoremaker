import { FifoSampleBuffer, RateTransposer, Stretch } from '@soundtouchjs/core';

export function processAudio(channels, sampleRate, speed, semitones) {
	const pitch = 2 ** (semitones / 12);
	const tempo = speed / pitch;
	const length = Math.ceil(channels[0].length / speed);
	if (speed === 1 && pitch === 1) return channels;

	const transposer = new RateTransposer();
	transposer.rate = pitch;
	const stretch = new Stretch({ sampleRate });
	stretch.tempo = tempo;

	// Stretch changes only tempo; resampling changes both pitch and tempo.
	let stages = [stretch];
	if (Math.abs(tempo - 1) < 1e-8) stages = [transposer];
	else if (pitch > 1) stages.push(transposer);
	else if (pitch < 1) stages.unshift(transposer);
	const input = new FifoSampleBuffer();
	const output = new FifoSampleBuffer();
	stages[0].inputBuffer = input;
	stages.at(-1).outputBuffer = output;
	if (stages.length === 2) {
		stages[0].outputBuffer = stages[1].inputBuffer = new FifoSampleBuffer();
	}

	const [left, right = left] = channels;
	const rendered = channels.map(() => new Float32Array(length));
	const block = new Float32Array(4096 * 2);
	let written = 0;
	// Feed silence past EOF to flush the stretch stage's lookahead, then cap to the target length.
	for (let offset = 0; written < length && offset < left.length + sampleRate; offset += 4096) {
		for (let i = 0; i < 4096; i++) {
			block[2 * i] = left[offset + i] ?? 0;
			block[2 * i + 1] = right[offset + i] ?? 0;
		}
		input.putSamples(block);
		for (const stage of stages) stage.process();

		while (output.frameCount && written < length) {
			const read = Math.min(output.frameCount, 4096, length - written);
			output.receiveSamples(block, read);
			for (let channel = 0; channel < rendered.length; channel++) {
				for (let i = 0; i < read; i++) rendered[channel][written + i] = block[2 * i + channel];
			}
			written += read;
		}
	}
	return rendered;
}
