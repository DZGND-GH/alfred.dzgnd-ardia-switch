/**
 * fast-alfred configuration for dzgnd-ardia-switch.
 * The workflow source is a single JXA file (src/dzgnd-ardia.js), bundled to
 * runtime/dzgnd-ardia.js. info.plist and icon.png live at the project root,
 * where fast-alfred expects them.
 *
 * @type {import('fast-alfred').FastAlfredConfig}
 */
module.exports = {
	bundlerOptions: {
		// Raw JXA: every Alfred command is an argument of `osascript -l JavaScript`.
		productionScripts: ['src/dzgnd-ardia.js'],
		targetDir: 'runtime',
		outputFormat: 'cjs',
		minify: false,
		// Required: the source exports nothing, so tree-shaking would strip all the code.
		treeShaking: false,
	},
};
