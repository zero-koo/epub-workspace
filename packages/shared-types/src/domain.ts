import type {
  AssetId,
  AutosaveId,
  ChapterId,
  ExportId,
  ImportId,
  ProjectId,
  UserId,
} from "./ids.js";

export type AssetKind =
  | "cover"
  | "image"
  | "font"
  | "source-epub"
  | "export-epub";

export type AutosaveSource =
  | "autosave"
  | "manual"
  | "pre-import-overwrite";

export type ImportStatus =
  | "awaiting-upload"
  | "pending"
  | "parsing"
  | "persisting"
  | "done"
  | "failed";

export type ExportStatus =
  | "pending"
  | "packaging"
  | "validating"
  | "done"
  | "failed"
  | "superseded";

export type ValidationStatus =
  | "pass"
  | "fail"
  | "skipped-by-user"
  | "skipped-rate-limited";

export interface ProjectMetadata {
  author?: string;
  publisher?: string;
  isbn?: string;
  description?: string;
  subjects?: string[];
  contributors?: { name: string; role: string }[];
}

export interface Project {
  id: ProjectId;
  ownerId: UserId;
  title: string;
  language: string;
  metadata: ProjectMetadata;
  coverAssetId: AssetId | null;
  sourceImportAssetId: AssetId | null;
  projectVersion: number;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// ProseMirror chapter doc — kept as `unknown` here so the codec owns the shape.
export type ChapterDoc = unknown;

export interface Chapter {
  id: ChapterId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  position: number;
  title: string;
  doc: ChapterDoc;
  docSchemaVersion: number;
  version: number;
  wordCount: number;
  isDraft: boolean;
  updatedAt: Date;
}

export interface Asset {
  id: AssetId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  kind: AssetKind;
  blobPath: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  createdAt: Date;
}

export interface ChapterAutosave {
  id: AutosaveId;
  chapterId: ChapterId;
  ownerId: UserId;
  deletedAt: Date | null;
  doc: ChapterDoc;
  docSchemaVersion: number;
  savedAt: Date;
  source: AutosaveSource;
}

export interface ImportRow {
  id: ImportId;
  createdBy: UserId;
  projectId: ProjectId | null;
  sourceBlobPath: string;
  clientSha256: string;
  serverSha256: string | null;
  byteSize: number;
  status: ImportStatus;
  warnings: unknown;
  uploadTokenRevoked: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  error: string | null;
}

export interface ExportRow {
  id: ExportId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  status: ExportStatus;
  options: { includeDrafts: boolean; validate: boolean };
  baseProjectVersion: number;
  assetId: AssetId | null;
  validation: {
    errors: unknown[];
    warnings: unknown[];
    status: ValidationStatus;
  } | null;
  supplantedBy: ExportId | null;
  startedAt: Date;
  finishedAt: Date | null;
  error: string | null;
}
