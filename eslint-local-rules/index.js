/**
 * Local ESLint rules for the openstation codebase.
 *
 * `eslint.config.mjs` loads this object as the `local-rules` plugin. Add
 * new rules by exporting them from it: each one is then available as
 * `local-rules/<key>`.
 */
module.exports = {
	'no-unchecked-cast': require('./no-unchecked-cast.cjs'),
	'os-component-registration': require('./os-component-registration.cjs'),
	'os-file-length': require('./os-file-length.cjs'),
};
