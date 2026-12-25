declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

export type UserId = Brand<string, "UserId">;
export type ProjectId = Brand<string, "ProjectId">;
export type ChapterId = Brand<string, "ChapterId">;
export type AssetId = Brand<string, "AssetId">;
export type AutosaveId = Brand<string, "AutosaveId">;
export type ImportId = Brand<string, "ImportId">;
export type ExportId = Brand<string, "ExportId">;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function asUserId(s: string): UserId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for UserId: ${s}`);
  }
  return s as UserId;
}
export function asProjectId(s: string): ProjectId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for ProjectId: ${s}`);
  }
  return s as ProjectId;
}
export function asChapterId(s: string): ChapterId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for ChapterId: ${s}`);
  }
  return s as ChapterId;
}
export function asAssetId(s: string): AssetId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for AssetId: ${s}`);
  }
  return s as AssetId;
}
export function asAutosaveId(s: string): AutosaveId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for AutosaveId: ${s}`);
  }
  return s as AutosaveId;
}
export function asImportId(s: string): ImportId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for ImportId: ${s}`);
  }
  return s as ImportId;
}
export function asExportId(s: string): ExportId {
  if (!UUID_RE.test(s)) {
    throw new Error(`invalid UUID for ExportId: ${s}`);
  }
  return s as ExportId;
}
