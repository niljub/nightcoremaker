const FFT_SIZE = 4096;
const BAND_COUNT = 32;
const WAVE_POINTS = 160;
const windowWeights = Float32Array.from({ length: FFT_SIZE }, (_, i) =>
	0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT_SIZE - 1))
);
const cos = Float32Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
	Math.cos(2 * Math.PI * i / FFT_SIZE)
);
const sin = Float32Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
	-Math.sin(2 * Math.PI * i / FFT_SIZE)
);
const reversed = new Uint16Array(FFT_SIZE);
for (let i = 1; i < FFT_SIZE; i++) {
	reversed[i] = (reversed[i >> 1] >> 1) + (i % 2) * (FFT_SIZE / 2);
}

function fft(real, imag) {
	for (let span = 2; span <= FFT_SIZE; span *= 2) {
		const half = span / 2;
		for (let start = 0; start < FFT_SIZE; start += span) {
			for (let j = 0; j < half; j++) {
				const a = start + j;
				const b = a + half;
				const phase = j * FFT_SIZE / span;
				const re = real[b] * cos[phase] - imag[b] * sin[phase];
				const im = real[b] * sin[phase] + imag[b] * cos[phase];
				real[b] = real[a] - re;
				imag[b] = imag[a] - im;
				real[a] += re;
				imag[a] += im;
			}
		}
	}
}

function analyzeFrame(buffer, time) {
	const bands = new Float32Array(BAND_COUNT);
	const waveform = new Float32Array(WAVE_POINTS);
	if (!buffer) return { bands, waveform, bass: 0 };

	const { sampleRate, numberOfChannels } = buffer;
	const center = Math.round(time * sampleRate);
	const first = center - FFT_SIZE / 2;
	const binHz = sampleRate / FFT_SIZE;
	const high = Math.min(16000, sampleRate / 2);
	const magnitudes = new Float32Array(FFT_SIZE / 2 + 1);
	const real = new Float32Array(FFT_SIZE);
	const imag = new Float32Array(FFT_SIZE);
	let loudest = -1;

	for (let channel = 0; channel < numberOfChannels; channel++) {
		const samples = buffer.getChannelData(channel);
		let energy = 0;
		for (let i = 0; i < FFT_SIZE; i++) {
			const sample = (samples[first + i] ?? 0) * windowWeights[i];
			real[reversed[i]] = sample;
			energy += sample * sample;
		}
		imag.fill(0);
		fft(real, imag);
		for (let i = 1; i < magnitudes.length; i++) {
			magnitudes[i] = Math.max(magnitudes[i], real[i] ** 2 + imag[i] ** 2);
		}
		if (energy > loudest) {
			loudest = energy;
			for (let i = 0; i < WAVE_POINTS; i++) {
				const offset = Math.round((i / (WAVE_POINTS - 1) - 0.5) * sampleRate * 0.035);
				waveform[i] = samples[center + offset] ?? 0;
			}
		}
	}

	let bass = 0;
	for (let i = Math.max(1, Math.ceil(35 / binHz)); i * binHz <= 150; i++) {
		bass = Math.max(bass, magnitudes[i]);
	}
	for (let band = 0; band < BAND_COUNT; band++) {
		const lowBin = Math.max(1, Math.round(40 * (high / 40) ** (band / BAND_COUNT) / binHz));
		const nextBin = Math.round(40 * (high / 40) ** ((band + 1) / BAND_COUNT) / binHz);
		let peak = 0;
		for (let i = lowBin; i < Math.max(lowBin + 1, nextBin); i++) {
			peak = Math.max(peak, magnitudes[i]);
		}
		bands[band] = Math.min(1, 2 * Math.sqrt(Math.sqrt(peak) * 4 / FFT_SIZE));
	}
	return { bands, waveform, bass: Math.min(1, Math.sqrt(bass) * 12 / FFT_SIZE) };
}

export const DEFAULT_PULSE_INTENSITY = 0.035;

export function renderFrame(buffer, time, settings) {
	const clampedTime = Math.max(0, Math.min(time, buffer?.duration ?? 0));
	const { bands, waveform, bass } = analyzeFrame(buffer, clampedTime);
	return {
		...settings,
		bands,
		waveform,
		zoom: 1 + (settings.pulseIntensity ?? DEFAULT_PULSE_INTENSITY) * bass,
		progress: buffer ? clampedTime / buffer.duration : 0
	};
}

const WIDTH = 1280;
const HEIGHT = 720;

function paintVisualizer(ctx, { style, bands, waveform }) {
	const left = 755;
	const width = 450;
	const bottom = 525;
	ctx.fillStyle = '#fff';
	ctx.strokeStyle = '#fff';
	ctx.lineWidth = 3;
	ctx.lineCap = 'round';
	ctx.beginPath();

	if (style === 'waveform') {
		for (let i = 0; i < waveform.length; i++) {
			const x = left + i * width / (waveform.length - 1);
			const y = bottom - 65 - waveform[i] * 100;
			if (i === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		}
	} else if (style === 'circle') {
		const x = left + width / 2;
		const y = bottom - 110;
		const radius = 72;
		ctx.arc(x, y, radius, 0, 2 * Math.PI);
		for (let i = 0; i < bands.length; i++) {
			const angle = i * 2 * Math.PI / bands.length - Math.PI / 2;
			const dx = Math.cos(angle);
			const dy = Math.sin(angle);
			const length = 4 + bands[i] * 95;
			ctx.moveTo(x + radius * dx, y + radius * dy);
			ctx.lineTo(x + (radius + length) * dx, y + (radius + length) * dy);
		}
	} else {
		const step = width / bands.length;
		for (let i = 0; i < bands.length; i++) {
			const height = 3 + bands[i] * 150;
			ctx.fillRect(left + i * step, bottom - height, step - 4, height);
		}
	}
	ctx.stroke();
}

const fittedCaptions = new WeakMap();

function fitCaption(ctx, text, size, minSize) {
	const maxWidth = 595;
	let label = text.toUpperCase();
	ctx.font = `900 ${size}px Arial, sans-serif`;
	const width = ctx.measureText(label).width;
	if (width > maxWidth) {
		size = Math.max(minSize, Math.floor(size * maxWidth / width));
		while (true) {
			ctx.font = `900 ${size}px Arial, sans-serif`;
			if (ctx.measureText(label).width <= maxWidth || size === minSize) break;
			size--;
		}
		if (ctx.measureText(label).width > maxWidth) {
			const characters = Array.from(label);
			let low = 0;
			let high = characters.length;
			while (low + 1 < high) {
				const middle = Math.floor((low + high) / 2);
				const candidate = `${characters.slice(0, middle).join('')}…`;
				if (ctx.measureText(candidate).width <= maxWidth) low = middle;
				else high = middle;
			}
			label = `${characters.slice(0, low).join('')}…`;
		}
	}
	return { text, label, font: ctx.font };
}

function paintCaption(ctx, text, y, size, minSize) {
	let captions = fittedCaptions.get(ctx);
	if (!captions) {
		captions = new Map();
		fittedCaptions.set(ctx, captions);
	}
	let caption = captions.get(size);
	if (caption?.text !== text) {
		caption = fitCaption(ctx, text, size, minSize);
		captions.set(size, caption);
	}
	ctx.font = caption.font;
	ctx.fillText(caption.label, 85, y);
}

function paintCornerIcon(ctx, icon = 'heart') {
	if (icon === 'heart') {
		ctx.beginPath();
		ctx.moveTo(1200, 642);
		ctx.bezierCurveTo(1192, 635, 1176, 625, 1176, 614);
		ctx.bezierCurveTo(1176, 600, 1192, 597, 1200, 608);
		ctx.bezierCurveTo(1208, 597, 1224, 600, 1224, 614);
		ctx.bezierCurveTo(1224, 625, 1208, 635, 1200, 642);
		ctx.fill();
	} else if (icon === 'star') {
		ctx.beginPath();
		for (let i = 0; i < 10; i++) {
			const angle = i * Math.PI / 5 - Math.PI / 2;
			const radius = i % 2 ? 11 : 25;
			const x = 1200 + Math.cos(angle) * radius;
			const y = 621 + Math.sin(angle) * radius;
			if (i === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		}
		ctx.closePath();
		ctx.fill();
	} else if (icon === 'note') {
		ctx.beginPath();
		ctx.ellipse(1189, 634, 11, 7, -0.3, 0, 2 * Math.PI);
		ctx.fill();
		ctx.beginPath();
		ctx.moveTo(1197, 632);
		ctx.lineTo(1197, 600);
		ctx.lineTo(1220, 608);
		ctx.lineTo(1220, 617);
		ctx.lineTo(1203, 611);
		ctx.lineTo(1203, 632);
		ctx.closePath();
		ctx.fill();
	}
}

export function paintFrame(ctx, frame) {
	const { image, artist, title, zoom, progress } = frame;
	const pixelScale = ctx.canvas.width / WIDTH;
	ctx.save();
	ctx.setTransform(pixelScale, 0, 0, ctx.canvas.height / HEIGHT, 0, 0);
	ctx.fillStyle = '#211829';
	ctx.fillRect(0, 0, WIDTH, HEIGHT);
	if (image) {
		const scale = zoom * Math.max(WIDTH / image.width, HEIGHT / image.height);
		const width = image.width * scale;
		const height = image.height * scale;
		ctx.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
	}
	const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
	shade.addColorStop(0, 'rgba(0, 0, 0, 0.14)');
	shade.addColorStop(0.42, 'rgba(0, 0, 0, 0.05)');
	shade.addColorStop(1, 'rgba(0, 0, 0, 0.78)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, WIDTH, HEIGHT);

	ctx.shadowColor = '#000';
	ctx.shadowBlur = 10 * pixelScale;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	paintVisualizer(ctx, frame);
	ctx.strokeStyle = '#fff';
	ctx.fillStyle = '#fff';
	ctx.lineWidth = 4;
	if (artist || title) {
		ctx.beginPath();
		ctx.moveTo(76, 550);
		ctx.lineTo(52, 550);
		ctx.lineTo(52, 645);
		ctx.lineTo(76, 645);
		ctx.moveTo(688, 550);
		ctx.lineTo(712, 550);
		ctx.lineTo(712, 645);
		ctx.lineTo(688, 645);
		ctx.stroke();

		paintCaption(ctx, artist, 585, 25, 18);
		paintCaption(ctx, title, artist ? 628 : 614, 44, 24);
	}
	paintCornerIcon(ctx, frame.cornerIcon);
	ctx.shadowBlur = 0;

	ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
	ctx.lineWidth = 2;
	ctx.strokeRect(22, 22, WIDTH - 44, HEIGHT - 44);
	ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
	ctx.fillRect(52, 668, WIDTH - 104, 5);
	ctx.fillStyle = '#fff';
	ctx.fillRect(52, 668, (WIDTH - 104) * progress, 5);
	ctx.restore();
}
