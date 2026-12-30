/**
 * WP Explorer — Agents: REST client over `/desktop-mode/v1/agents`.
 *
 * Every call routes through `trackedFetch` (source
 * `desktop-mode/agents`) with the shell's REST root + nonce
 * (`wp.os.config` — the boot payload every shell page carries).
 * Errors are normalized to `Error` instances carrying the server's
 * `message` when one exists.
 *
 * @public
 */

import { agentRequestId, runAgentJob } from '../../../src/agents-jobs';
import { trackedFetch } from '../../../src/tracked-fetch';
import { restErrorFromBody } from '../../../src/core/api-client';
import type {
	Ability,
	Agent,
	AgentInvokeResult,
	MioLook,
	Trigger,
} from '../../../src/agents-types';

const SOURCE = { source: 'desktop-mode/agents' };

function shellRest(): { restRoot: string; restNonce: string } {
	const config = (
		window.wp as
			| { os?: { config?: { restUrl?: string; restNonce?: string } } }
			| undefined
	)?.os?.config;
	return {
		restRoot: String( config?.restUrl ?? '' ),
		restNonce: String( config?.restNonce ?? '' ),
	};
}

function agentsUrl( path = '' ): string {
	const root = shellRest().restRoot.replace( /\/+$/, '' );
	return `${ root }/desktop-mode/v1/agents${ path }`;
}

async function request< T >(
	url: string,
	init: RequestInit = {},
): Promise< T > {
	const res = await trackedFetch(
		url,
		{
			...init,
			headers: {
				'Content-Type': 'application/json',
				'X-WP-Nonce': shellRest().restNonce,
				...( init.headers || {} ),
			},
		},
		SOURCE,
	);
	const body = ( await res.json().catch( () => null ) ) as T | null;
	if ( ! res.ok ) {
		throw restErrorFromBody( res.status, body );
	}
	return body as T;
}

export function listAgents(): Promise< Agent[] > {
	return request< Agent[] >( agentsUrl() );
}

export interface CreateAgentPayload {
	name: string;
	role: string;
	description?: string;
	instructions?: string;
	/**
	 * The whole definition goes in the CREATE call, abilities and
	 * triggers included. No follow-up patch: the route's arg list
	 * accepts every one of these and `openstation_agent_create()`
	 * writes them, so an agent is never briefly on the site in a
	 * half-configured state.
	 */
	abilities?: string[];
	triggers?: Trigger[];
	vibes?: string;
	face?: MioLook;
	faceSeed?: number;
}

export function createAgent( payload: CreateAgentPayload ): Promise< Agent > {
	return request< Agent >( agentsUrl(), {
		method: 'POST',
		body: JSON.stringify( payload ),
	} );
}

export interface UpdateAgentPayload {
	name?: string;
	role?: string;
	description?: string;
	instructions?: string;
	abilities?: string[];
	triggers?: Trigger[];
	model?: string;
	rateLimit?: number;
	vibes?: string;
	face?: MioLook;
	faceSeed?: number;
}

export function updateAgent(
	id: number,
	patch: UpdateAgentPayload,
): Promise< Agent > {
	return request< Agent >( agentsUrl( `/${ id }` ), {
		method: 'POST',
		body: JSON.stringify( patch ),
	} );
}

export function deleteAgent(
	id: number,
): Promise< { deleted: boolean; id: number } > {
	return request< { deleted: boolean; id: number } >(
		agentsUrl( `/${ id }` ),
		{ method: 'DELETE' },
	);
}

export function invokeAgent(
	id: number,
	message: string,
): Promise< AgentInvokeResult > {
	return runAgentJob( id, { message, source: 'chat', history: [] }, shellRest(), agentRequestId() );
}

export function fetchAbilitiesCatalogue(): Promise< Ability[] > {
	return request< Ability[] >( agentsUrl( '/abilities' ) );
}
