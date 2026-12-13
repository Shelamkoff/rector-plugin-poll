/**
 * Normalize an untrusted runtime result without retaining arbitrary fields.
 * Unknown option ids and active avatar URLs are discarded.
 * @param {unknown} input
 * @param {string[]} optionIds
 * @param {number} [maxVoters]
 * @param {'single' | 'multiple'} [selectionType]
 * @returns {PollResults}
 */
export function normalizePollResults(input: unknown, optionIds: string[], maxVoters?: number, selectionType?: "single" | "multiple"): PollResults;
/** @param {unknown} data */
export function validatePollData(data: unknown): boolean;
/**
 * Apply a local vote and return a new immutable runtime snapshot.
 * @param {PollResults | undefined} current
 * @param {string[]} previousIds
 * @param {string[]} nextIds
 * @param {string[]} optionIds
 * @returns {PollResults}
 */
export function applyLocalPollVote(current: PollResults | undefined, previousIds: string[], nextIds: string[], optionIds: string[]): PollResults;
/**
 * Decide whether a runtime result may replace the currently displayed revision.
 * Opaque unequal revisions follow arrival order unless the host supplies an
 * ordering function. Equal revisions are idempotent and therefore ignored.
 *
 * @param {string | undefined} next
 * @param {string | undefined} current
 * @param {((next: string, current: string) => number) | undefined} compare
 */
export function shouldAcceptPollRevision(next: string | undefined, current: string | undefined, compare: ((next: string, current: string) => number) | undefined): boolean;
/**
 * @typedef {import('@shelamkoff/rector-model/shared/blockDataTypes.js').PollOption} PollOption
 * @typedef {import('@shelamkoff/rector-model/shared/blockDataTypes.js').PollOptionResult} PollOptionResult
 * @typedef {import('@shelamkoff/rector-model/shared/blockDataTypes.js').PollVoter} PollVoter
 * @typedef {import('@shelamkoff/rector-model/shared/blockDataTypes.js').PollResults} PollResults
 * @typedef {import('@shelamkoff/rector-model/shared/blockDataTypes.js').PollData} PollData
 */
export const POLL_RESULTS_MODES: readonly string[];
export type PollOption = import("@shelamkoff/rector-model/shared/blockDataTypes.js").PollOption;
export type PollOptionResult = import("@shelamkoff/rector-model/shared/blockDataTypes.js").PollOptionResult;
export type PollVoter = import("@shelamkoff/rector-model/shared/blockDataTypes.js").PollVoter;
export type PollResults = import("@shelamkoff/rector-model/shared/blockDataTypes.js").PollResults;
export type PollData = import("@shelamkoff/rector-model/shared/blockDataTypes.js").PollData;
