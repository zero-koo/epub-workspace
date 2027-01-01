/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as assets from "../assets.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as blobStore from "../blobStore.js";
import type * as bookText from "../bookText.js";
import type * as chapterOps from "../chapterOps.js";
import type * as chapters from "../chapters.js";
import type * as cleanup_abandoned from "../cleanup/abandoned.js";
import type * as cleanup_autosaves from "../cleanup/autosaves.js";
import type * as cleanup_chapters from "../cleanup/chapters.js";
import type * as cleanup_clips from "../cleanup/clips.js";
import type * as cleanup_drift from "../cleanup/drift.js";
import type * as cleanup_exportParts from "../cleanup/exportParts.js";
import type * as cleanup_files from "../cleanup/files.js";
import type * as cleanup_jobs from "../cleanup/jobs.js";
import type * as cleanup_orphans from "../cleanup/orphans.js";
import type * as cleanup_purge from "../cleanup/purge.js";
import type * as cleanup_trash from "../cleanup/trash.js";
import type * as cleanup_validation from "../cleanup/validation.js";
import type * as clips from "../clips.js";
import type * as crons from "../crons.js";
import type * as editorEvents from "../editorEvents.js";
import type * as exportJob from "../exportJob.js";
import type * as exports from "../exports.js";
import type * as files from "../files.js";
import type * as importJob from "../importJob.js";
import type * as imports from "../imports.js";
import type * as jobAccess from "../jobAccess.js";
import type * as jobs from "../jobs.js";
import type * as lib_assetRefs from "../lib/assetRefs.js";
import type * as lib_bookFields from "../lib/bookFields.js";
import type * as lib_chapterBody from "../lib/chapterBody.js";
import type * as lib_chapterOrder from "../lib/chapterOrder.js";
import type * as lib_exportSnapshot from "../lib/exportSnapshot.js";
import type * as lib_importErrors from "../lib/importErrors.js";
import type * as lib_importWarnings from "../lib/importWarnings.js";
import type * as lib_jobEnd from "../lib/jobEnd.js";
import type * as lib_outline from "../lib/outline.js";
import type * as lib_parts from "../lib/parts.js";
import type * as lib_projectLimit from "../lib/projectLimit.js";
import type * as lib_projectRevision from "../lib/projectRevision.js";
import type * as lib_publicErrors from "../lib/publicErrors.js";
import type * as lib_sanitizeRemotely from "../lib/sanitizeRemotely.js";
import type * as lib_sniffImage from "../lib/sniffImage.js";
import type * as lib_toc from "../lib/toc.js";
import type * as lib_tocEntries from "../lib/tocEntries.js";
import type * as lib_unloggedArgs from "../lib/unloggedArgs.js";
import type * as lib_workerCall from "../lib/workerCall.js";
import type * as log from "../log.js";
import type * as owner from "../owner.js";
import type * as parts from "../parts.js";
import type * as projects from "../projects.js";
import type * as trash from "../trash.js";
import type * as users from "../users.js";
import type * as validation from "../validation.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  assets: typeof assets;
  audit: typeof audit;
  auth: typeof auth;
  blobStore: typeof blobStore;
  bookText: typeof bookText;
  chapterOps: typeof chapterOps;
  chapters: typeof chapters;
  "cleanup/abandoned": typeof cleanup_abandoned;
  "cleanup/autosaves": typeof cleanup_autosaves;
  "cleanup/chapters": typeof cleanup_chapters;
  "cleanup/clips": typeof cleanup_clips;
  "cleanup/drift": typeof cleanup_drift;
  "cleanup/exportParts": typeof cleanup_exportParts;
  "cleanup/files": typeof cleanup_files;
  "cleanup/jobs": typeof cleanup_jobs;
  "cleanup/orphans": typeof cleanup_orphans;
  "cleanup/purge": typeof cleanup_purge;
  "cleanup/trash": typeof cleanup_trash;
  "cleanup/validation": typeof cleanup_validation;
  clips: typeof clips;
  crons: typeof crons;
  editorEvents: typeof editorEvents;
  exportJob: typeof exportJob;
  exports: typeof exports;
  files: typeof files;
  importJob: typeof importJob;
  imports: typeof imports;
  jobAccess: typeof jobAccess;
  jobs: typeof jobs;
  "lib/assetRefs": typeof lib_assetRefs;
  "lib/bookFields": typeof lib_bookFields;
  "lib/chapterBody": typeof lib_chapterBody;
  "lib/chapterOrder": typeof lib_chapterOrder;
  "lib/exportSnapshot": typeof lib_exportSnapshot;
  "lib/importErrors": typeof lib_importErrors;
  "lib/importWarnings": typeof lib_importWarnings;
  "lib/jobEnd": typeof lib_jobEnd;
  "lib/outline": typeof lib_outline;
  "lib/parts": typeof lib_parts;
  "lib/projectLimit": typeof lib_projectLimit;
  "lib/projectRevision": typeof lib_projectRevision;
  "lib/publicErrors": typeof lib_publicErrors;
  "lib/sanitizeRemotely": typeof lib_sanitizeRemotely;
  "lib/sniffImage": typeof lib_sniffImage;
  "lib/toc": typeof lib_toc;
  "lib/tocEntries": typeof lib_tocEntries;
  "lib/unloggedArgs": typeof lib_unloggedArgs;
  "lib/workerCall": typeof lib_workerCall;
  log: typeof log;
  owner: typeof owner;
  parts: typeof parts;
  projects: typeof projects;
  trash: typeof trash;
  users: typeof users;
  validation: typeof validation;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authGoogle: import("@convex-dev/auth/components/google/_generated/component.js").ComponentApi<"authGoogle">;
};
