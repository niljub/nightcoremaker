export async function renderAudio(buffer, speed, pitch, signal) {
	signal.throwIfAborted();
	if (speed === 1 && pitch === 0) return buffer;
	const { sampleRate, numberOfChannels } = buffer;
	const worker = new Worker(new URL('./audio.worker.js', import.meta.url), { type: 'module' });
	let cancel;
	try {
		const channels = await new Promise((resolve, reject) => {
			cancel = () => reject(signal.reason);
			signal.addEventListener('abort', cancel, { once: true });
			worker.onmessage = (event) => resolve(event.data);
			worker.onerror = reject;
			worker.onmessageerror = reject;
			const input = Array.from({ length: numberOfChannels }, (_, i) => {
				const channel = new Float32Array(buffer.length);
				buffer.copyFromChannel(channel, i);
				return channel;
			});
			worker.postMessage({ channels: input, sampleRate, speed, pitch }, input.map((channel) => channel.buffer));
		});
		const audio = new AudioBuffer({ length: channels[0].length, numberOfChannels, sampleRate });
		channels.forEach((channel, i) => audio.copyToChannel(channel, i));
		return audio;
	} finally {
		signal.removeEventListener('abort', cancel);
		worker.terminate();
	}
}

export function encodeWav(buffer, volume) {
	const { length, numberOfChannels, sampleRate } = buffer;
	const bytesPerFrame = numberOfChannels * 2;
	const pcmBytes = length * bytesPerFrame;
	const bytes = new ArrayBuffer(44 + pcmBytes);
	const view = new DataView(bytes);
	const writeTag = (offset, tag) => {
		for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i));
	};

	writeTag(0, 'RIFF');
	view.setUint32(4, bytes.byteLength - 8, true);
	writeTag(8, 'WAVE');
	writeTag(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, numberOfChannels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * bytesPerFrame, true);
	view.setUint16(32, bytesPerFrame, true);
	view.setUint16(34, 16, true);
	writeTag(36, 'data');
	view.setUint32(40, pcmBytes, true);

	const channels = Array.from({ length: numberOfChannels }, (_, i) => buffer.getChannelData(i));
	let offset = 44;
	for (let frame = 0; frame < length; frame++) {
		for (const channel of channels) {
			const sample = Math.max(-1, Math.min(1, channel[frame] * volume));
			view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
			offset += 2;
		}
	}
	return bytes;
}
