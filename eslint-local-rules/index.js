/**
 * Local ESLint rules for the openstation codebase.
 *
 * `eslint.config.mjs` loads this object as the `local-rules` plugin. Add
 * new rules by exporting them from it: each one is then available as
 * `local-rules/<key>`.
 */
module.exports = {
	'os-component-registration': require('./os-component-registration.cjs'),
	'os-file-length': require('./os-file-length.cjs'),
	'os-no-raw-controls': require('./os-no-raw-controls.cjs'),
	'os-untrusted-html': require('./os-untrusted-html.cjs'),
};
