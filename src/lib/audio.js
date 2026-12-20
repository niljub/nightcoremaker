export function renderAudio(buffer, rate) {
	const length = Math.max(1, Math.ceil(buffer.length / rate));
	const channels = Math.min(buffer.numberOfChannels, 2);
	const context = new OfflineAudioContext(channels, length, buffer.sampleRate);
	const source = context.createBufferSource();
	source.buffer = buffer;
	source.playbackRate.value = rate;
	source.connect(context.destination);
	source.start();
	return context.startRendering();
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
