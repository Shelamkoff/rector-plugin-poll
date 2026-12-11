import type {} from './locale/keys.js'
/**
 * @typedef {import('../../shared/pollData.js').PollResults} PollResults
 * @typedef {Object} PollDataSource
 * @property {(context:{pollId:string,signal:AbortSignal})=>Promise<PollResults>} load Load the latest results for a poll.
 * @property {(context:{pollId:string,optionIds:string[],revision?:string,signal:AbortSignal})=>Promise<PollResults>} vote Submit a vote and return the resulting poll state.
 * @property {(context:{pollId:string,signal:AbortSignal,onUpdate(results:PollResults):void,onError(error:unknown):void})=>void|(()=>void)} [subscribe] Subscribe to live poll result updates; return an optional disposer.
 */
/**
 * Create an immutable Poll block definition with optional remote loading, voting, and live result subscription.
 * @param {{dataSource?:PollDataSource,onError?:(error:unknown)=>void|Promise<void>,maxVoters?:number,compareRevisions?:(next:string,current:string)=>number,injectStyles?:boolean,css?:string}} [config]
 * @returns {import('../../plugin-kit/types.js').BlockPluginDefinition<any>}
 */
export function createPollPlugin(config?: {
    dataSource?: PollDataSource;
    onError?: (error: unknown) => void | Promise<void>;
    maxVoters?: number;
    compareRevisions?: (next: string, current: string) => number;
    injectStyles?: boolean;
    css?: string;
}): import("@shelamkoff/rector-model/plugin-kit/types.js").BlockPluginDefinition<any>;
export type PollResults = import("../../shared/pollData.js").PollResults;
export type PollDataSource = {
    /**
     * Load the latest results for a poll.
     */
    load: (context: {
        pollId: string;
        signal: AbortSignal;
    }) => Promise<PollResults>;
    /**
     * Submit a vote and return the resulting poll state.
     */
    vote: (context: {
        pollId: string;
        optionIds: string[];
        revision?: string;
        signal: AbortSignal;
    }) => Promise<PollResults>;
    /**
     * Subscribe to live poll result updates; return an optional disposer.
     */
    subscribe?: (context: {
        pollId: string;
        signal: AbortSignal;
        onUpdate(results: PollResults): void;
        onError(error: unknown): void;
    }) => void | (() => void);
};
