/**
 * Custom ESLint rule: `os-no-raw-controls`.
 *
 * A control is a component of the kit: `<os-button>`, not `<button>`.
 * The component brings its keyboard, its focus ring, its theme tokens
 * and its accessibility with it. A raw element has none of them, and on
 * the desktop it looks like something out of an old admin page.
 *
 * The rule looks for the elements that have a component, in the two
 * ways the code writes them: `createElement( 'button' )`, with the
 * `el()` helpers around it, and a tag inside a string or a template.
 */

'use strict';

/** What the kit has for each element. */
const KIT = {
	button: '`<os-button>`, or `<os-card interactive>` for a card that is clicked',
	details: '`<os-disclosure>`',
	dialog: '`<os-modal>`, or `osConfirm()` for a question',
	input:
		'`<os-text-field>`, or the one for its type: `<os-checkbox>`, `<os-switch>`, `<os-number-field>`, `<os-range-field>`, `<os-color-field>`',
	progress: '`<os-progress-bar>`',
	select: '`<os-select>`',
	textarea: '`<os-textarea>`',
};

const TAG = new RegExp( `<(${ Object.keys( KIT ).join( '|' ) })(?=[\\s/>]|$)`, 'gi' );

/** The kit has no file picker, and a hidden input is not a control. */
const NOT_A_CONTROL = [ 'file', 'hidden' ];
const NOT_A_CONTROL_TAG = new RegExp( `^<input[^>]*\\stype=["']?(?:${ NOT_A_CONTROL.join( '|' ) })\\b`, 'i' );

module.exports = {
	meta: {
		type: 'suggestion',
		docs: {
			description: 'Disallow a raw HTML control where the component kit has one.',
		},
		schema: [],
		messages: {
			useTheKit:
				'The kit has a component for `<{{element}}>`: {{component}}. It brings the keyboard, the focus ring, the theme and the accessibility with it. `src/ui/components/index.ts` lists them all. If none of them fits, keep the element and say why: {{disable}}. The rule: AGENTS.md, "Use `os-*` components, not raw HTML controls".',
		},
	},

	create( context ) {
		const { sourceCode } = context;

		function report( element, loc, disable ) {
			context.report( {
				loc,
				messageId: 'useTheKit',
				data: { element, component: KIT[ element.toLowerCase() ], disable },
			} );
		}

		/** `const picker = document.createElement( 'input' ); picker.type = 'file';` */
		function becomesNoControl( { parent } ) {
			return (
				parent.type === 'VariableDeclarator' &&
				sourceCode.getDeclaredVariables( parent ).some( ( { references } ) =>
					references.some( ( { identifier: { parent: member } } ) =>
						member.property?.name === 'type' &&
						NOT_A_CONTROL.includes( member.parent.right?.value )
					)
				)
			);
		}

		/** A string or a piece of a template that has a tag in it. */
		function checkMarkup( node ) {
			for ( const { 0: tag, 1: element, index } of sourceCode.getText( node ).matchAll( TAG ) ) {
				const start = node.range[ 0 ] + index;
				if ( ! NOT_A_CONTROL_TAG.test( sourceCode.text.slice( start ) ) ) {
					report(
						element,
						{
							start: sourceCode.getLocFromIndex( start ),
							end: sourceCode.getLocFromIndex( start + tag.length ),
						},
						// A comment for the next line cannot go inside a template.
						'`/* eslint-disable local-rules/os-no-raw-controls -- <reason> */` above the template, and `/* eslint-enable local-rules/os-no-raw-controls */` below it'
					);
				}
			}
		}

		return {
			CallExpression( node ) {
				const { callee, arguments: [ tag ] } = node;
				if ( ! /^(?:createElement|el|h)$/.test( callee.property?.name ?? callee.name ) ) {
					return;
				}
				// `createElement( isLink ? 'a' : 'button' )`
				for ( const { value } of [ tag, tag?.consequent, tag?.alternate ].filter( Boolean ) ) {
					if ( Object.hasOwn( KIT, String( value ).toLowerCase() ) && ! becomesNoControl( node ) ) {
						report(
							value,
							node.loc,
							'`// eslint-disable-next-line local-rules/os-no-raw-controls -- <reason>`'
						);
					}
				}
			},
			Literal( node ) {
				if ( typeof node.value === 'string' ) {
					checkMarkup( node );
				}
			},
			TemplateElement: checkMarkup,
		};
	},
};
