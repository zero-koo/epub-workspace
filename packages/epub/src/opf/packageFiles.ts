/** OPF 가 적는 파일들. 경로는 모두 아카이브 안 경로이고 매니페스트의 `id` 는 밖으로 내보내지 않는다. */
export interface PackageFiles {
  manifest: ManifestItem[];
  /** 읽는 순서대로 적은 챕터 파일의 경로. */
  spine: string[];
  /** 표지 이미지의 경로. */
  coverPath?: string;
}

export interface ManifestItem {
  path: string;
  mediaType: string;
}
