export interface SkipLinksProps {
  /** 건너뛸 곳. 그 `id` 의 요소가 없으면 `<main>` 으로 간다. */
  links: readonly { id: string; label: string }[];
  /** 화면이 제 링크를 따로 두면 숨는다. */
  isDefault?: boolean;
}

/** 첫 `Tab` 에 나오는 링크(docs/SCREENS.md §3.5). 화면의 맨 앞에 둔다. */
export function SkipLinks({ links, isDefault = false }: SkipLinksProps) {
  return (
    <div
      className={`fixed top-2 left-2 z-50 flex gap-2 ${isDefault ? "in-[body:has([data-own-skip-links])]:hidden" : ""}`}
      data-own-skip-links={isDefault ? undefined : ""}
    >
      {links.map(({ id, label }) => (
        <a
          className="sr-only rounded-control bg-primary px-3 py-1 text-on-primary focus:not-sr-only"
          href={`#${id}`}
          key={id}
          onClick={(event) => {
            // 주소에 `#` 를 남기지 않는다.
            event.preventDefault();
            const target =
              document.querySelector<HTMLElement>(`#${id}`) ??
              document.querySelector<HTMLElement>("main");
            if (target !== null) {
              target.tabIndex = -1;
              target.focus();
            }
          }}
        >
          {label}
        </a>
      ))}
    </div>
  );
}
