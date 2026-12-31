/**
 * Server-driven command-palette sync.
 *
 * `openstation_register_command_script()` names a script that registers
 * commands; `src/script-registry-sync.ts` loads it, and takes its
 * commands out and back in with the plugin. The metadata of
 * `openstation_register_command()` says which script a command belongs
 * to when the script does not say it with `owner`.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import { listCommands, registerCommand, unregisterCommand } from '../commands';
import type {
	DesktopCommandScriptServerEntry,
	DesktopCommandServerEntry,
} from '../types';

export function createCommandRegistrySync(): (
	scripts: DesktopCommandScriptServerEntry[],
	commands?: DesktopCommandServerEntry[],
) => Promise< void > {
	const sync = createScriptRegistrySync( {
		surface: 'command',
		// A command goes by its slug, and the shared sync by an id.
		list: () =>
			listCommands().map( ( command ) => ( {
				id: command.slug,
				owner: command.owner,
				command,
			} ) ),
		register: ( { command } ) => registerCommand( command ),
		unregister: unregisterCommand,
	} );
	return ( scripts, commands ) =>
		sync(
			scripts,
			commands?.map( ( { slug, scriptHandle } ) => ( { id: slug, scriptHandle } ) ),
		);
}
