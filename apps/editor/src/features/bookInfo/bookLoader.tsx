import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { CatchBoundary, type ErrorComponentProps } from "@tanstack/react-router";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { useLiveQuery, valueOrThrow } from "../../lib/liveQuery.js";
import { errorCode, errorMessage } from "../../lib/messages.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { Failure, Loading, Skeleton } from "../../ui/states.js";
import { BookActions } from "./bookActions.js";
import { type BookFields, type BookForm, fieldsOf, isSameBook } from "./bookForm.js";
import { BookTextFields } from "./bookTextFields.js";
import { CoverField } from "./coverField.js";
import type { CoverUpload } from "./coverUpload.js";

interface BookLoaderProps {
  projectId: Id<"projects">;
  /** 책을 아직 받지 못했으면 `null` 이다. */
  form: BookForm | null;
  isDirty: boolean;
  isSaving: boolean;
  cover: CoverUpload;
  onForm: (form: BookForm) => void;
  /** 서버의 값으로 칸을 새로 채운다. */
  onStart: (base: BookFields) => void;
  /** 다른 화면으로 옮기기 전에 서랍을 닫는다. */
  onLeave: () => void;
}

/** 서랍이 열려 있는 동안 책을 구독한다. 실패해도 서랍 안에서 그친다. */
export function BookLoader(props: BookLoaderProps) {
  return (
    <CatchBoundary errorComponent={NotLoaded} getResetKey={() => props.projectId}>
      <LoadedBook {...props} />
    </CatchBoundary>
  );
}

function NotLoaded({ error, reset }: ErrorComponentProps) {
  return errorCode(error) === "not-found" ? (
    <Failure message={errorMessage(error)} />
  ) : (
    <Failure
      message="책 정보를 불러오지 못했습니다. 책은 서버에 그대로 있습니다."
      onRetry={reset}
    />
  );
}

function LoadedBook({
  projectId,
  form,
  isDirty,
  isSaving,
  cover,
  onForm,
  onStart,
  onLeave,
}: BookLoaderProps) {
  const project = valueOrThrow(useLiveQuery(api.projects.get, { projectId }));
  const importId = valueOrThrow(useLiveQuery(api.imports.ofProject, { projectId }));

  // 이미 받은 책이면 서랍이 초점 자리를 고르기 전에 칸이 있어야 한다.
  useLayoutEffect(() => {
    if (project !== undefined && form === null) {
      onStart(project);
    }
  }, [project, form, onStart]);

  if (project === undefined || form === null) {
    return <LoadingBook />;
  }
  // 저장하는 동안에는 내 저장이 구독으로 먼저 온다.
  const isKnown =
    isSaving || isSameBook(project, form.base) || isSameBook(project, fieldsOf(form.draft));
  return (
    <div className="flex flex-col gap-4">
      {isKnown ? null : (
        <Banner
          actions={<Button onClick={() => onStart(project)}>새로 불러오기</Button>}
          title="다른 곳에서 책 정보가 바뀌었습니다."
          tone="warning"
        >
          저장하면 덮어씁니다.
        </Banner>
      )}
      <CoverField assetId={project.coverAssetId ?? null} cover={cover} />
      <WhileEditing isSaving={isSaving}>
        <BookTextFields form={form} onForm={onForm} />
      </WhileEditing>
      <BookActions
        importId={importId ?? null}
        isDirty={isDirty}
        onLeave={onLeave}
        projectId={projectId}
        title={project.title}
      />
    </div>
  );
}

/** 저장을 보낸 뒤에 고친 것은 저장되지 않은 채 서랍이 닫힌다. 그동안 칸을 막는다. */
function WhileEditing({ isSaving, children }: { isSaving: boolean; children: ReactNode }) {
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    // 칸이 서랍보다 늦게 오면 초점이 서랍의 제목에 있거나, 없어진 「다시 시도」와 함께 사라졌다. 작가가 서랍의 버튼으로
    // 옮겼으면 그대로 둔다. 서랍을 연 버튼에 초점이 남아 있을 때도 있어, 서랍 안의 버튼인지 본다.
    const fields = ref.current;
    if (!fields?.closest("[data-window]")?.querySelector("button:focus")) {
      fields?.querySelector("input")?.focus();
    }
  }, []);
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-4 disabled:opacity-50"
      disabled={isSaving}
      ref={ref}
    >
      <legend className="sr-only">책 정보</legend>
      {children}
    </fieldset>
  );
}

const ROWS = ["title", "author", "language", "description"];

function LoadingBook() {
  return (
    <Loading label="책 정보를 불러오는 중">
      <div className="flex flex-col gap-4">
        <Skeleton className="aspect-2/3 w-24" />
        {ROWS.map((row) => (
          <Skeleton className="h-8 w-full" key={row} />
        ))}
      </div>
    </Loading>
  );
}
