/*! SoundTouchJS Core and Lanczos interpolation, MPL-2.0 (https://mozilla.org/MPL/2.0/).
 * Source: https://github.com/cutterbl/SoundTouchJS
 */
import { processAudio } from './process-audio.js';

self.onmessage = ({ data: { channels, sampleRate, speed, pitch } }) => {
	const rendered = processAudio(channels, sampleRate, speed, pitch);
	self.postMessage(rendered, rendered.map((channel) => channel.buffer));
};
