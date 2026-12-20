import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter(),
		paths: {
			base: process.env.BASE_PATH ?? (process.env.NODE_ENV === 'production' ? '/nightcoremaker' : '')
		}
	}
};

export default config;
