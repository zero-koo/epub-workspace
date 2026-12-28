import { X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { flushSync } from "react-dom";
import { formatLanguage } from "../../lib/format.js";
import { isComposing } from "../../lib/shortcuts.js";
import { Button, IconButton } from "../../ui/button.js";
import { SelectField, TextArea, TextField } from "../../ui/field.js";
import {
  addContributor,
  addSubject,
  type BookDraft,
  type BookForm,
  errorsOf,
  type FieldErrors,
  type LanguageChoice,
  LIMITS,
  LISTED_LANGUAGES,
  LISTED_ROLES,
  type LimitedField,
  MAX_ITEMS,
  type RoleChoice,
  roleName,
  WRITTEN,
} from "./bookForm.js";

const BY_HAND = { value: WRITTEN, label: "직접 입력" } as const;
const LANGUAGES: { value: LanguageChoice; label: string }[] = [
  ...LISTED_LANGUAGES.map((value) => ({ value, label: formatLanguage(value) })),
  BY_HAND,
];
const ROLES: { value: RoleChoice; label: string }[] = [
  { value: "trl", label: LISTED_ROLES.trl },
  { value: "ill", label: LISTED_ROLES.ill },
  { value: "edt", label: LISTED_ROLES.edt },
  BY_HAND,
];

/** 글을 그대로 적는 칸. */
type PlainField = "author" | "description" | "isbn" | "publisher" | "title";

interface FieldsProps {
  draft: BookDraft;
  errors: FieldErrors;
  onEdit: (edit: Partial<BookDraft>) => void;
}

export function BookTextFields({
  form,
  onForm,
}: {
  form: BookForm;
  onForm: (form: BookForm) => void;
}) {
  const { draft, checked } = form;
  const all = errorsOf(draft);
  const errors: FieldErrors = Object.fromEntries(
    Object.entries(all).filter(([field]) => checked.has(field as LimitedField)),
  );
  const onEdit = (edit: Partial<BookDraft>) => onForm({ ...form, draft: { ...draft, ...edit } });
  /** 틀렸으면 더하지 않고 이유를 보인다. */
  const add = (fields: LimitedField[], added: (from: BookDraft) => BookDraft) =>
    onForm(
      fields.some((field) => all[field] !== undefined)
        ? { ...form, checked: new Set([...checked, ...fields]) }
        : { ...form, draft: added(draft) },
    );
  const plain = (field: PlainField) => ({
    error: errors[field],
    limit: LIMITS[field],
    onChange: (value: string) => onEdit({ [field]: value }),
    value: draft[field],
  });

  return (
    <>
      <TextField autoComplete="off" label="제목" {...plain("title")} />
      <TextField autoComplete="off" label="저자" {...plain("author")} />
      <SelectField
        label="언어"
        onChange={(languageChoice) => onEdit({ languageChoice })}
        options={LANGUAGES}
        value={draft.languageChoice}
      />
      {draft.languageChoice === WRITTEN && (
        <TextField
          autoCapitalize="none"
          autoComplete="off"
          error={errors.language}
          label="언어 태그"
          limit={LIMITS.language}
          onChange={(writtenLanguage) => onEdit({ writtenLanguage })}
          spellCheck={false}
          value={draft.writtenLanguage}
        />
      )}
      <TextArea label="소개" rows={5} {...plain("description")} />
      <TextField autoComplete="off" label="출판사" {...plain("publisher")} />
      <TextField autoComplete="off" label="ISBN" {...plain("isbn")} />
      <Subjects
        draft={draft}
        errors={errors}
        onAdd={() => add(["subjects"], addSubject)}
        onEdit={onEdit}
      />
      <Contributors
        draft={draft}
        errors={errors}
        onAdd={() => add(["contributors.name", "contributors.role"], addContributor)}
        onEdit={onEdit}
      />
    </>
  );
}

function Subjects({ draft, errors, onEdit, onAdd }: FieldsProps & { onAdd: () => void }) {
  const { subjects, newSubject } = draft;
  return (
    <ItemList
      items={subjects.map(({ id, value }) => ({ id, name: value }))}
      label="주제"
      onAdd={onAdd}
      onRemove={(id) => onEdit({ subjects: subjects.filter((subject) => subject.id !== id) })}
    >
      {(onKeyDown) => (
        <TextField
          autoComplete="off"
          error={errors.subjects}
          label="더할 주제"
          limit={LIMITS.subjects}
          onChange={(value) => onEdit({ newSubject: value })}
          onKeyDown={onKeyDown}
          value={newSubject}
        />
      )}
    </ItemList>
  );
}

function Contributors({ draft, errors, onEdit, onAdd }: FieldsProps & { onAdd: () => void }) {
  const { contributors, newContributor } = draft;
  const edit = (change: Partial<BookDraft["newContributor"]>) =>
    onEdit({ newContributor: { ...newContributor, ...change } });
  return (
    <ItemList
      items={contributors.map(({ id, name, role }) => ({ id, name, note: roleName(role) }))}
      label="기여자"
      onAdd={onAdd}
      onRemove={(id) => onEdit({ contributors: contributors.filter((one) => one.id !== id) })}
    >
      {(onKeyDown) => (
        <>
          <div className="grid grid-cols-2 gap-2">
            <TextField
              autoComplete="off"
              error={errors["contributors.name"]}
              label="더할 기여자의 이름"
              limit={LIMITS["contributors.name"]}
              onChange={(name) => edit({ name })}
              onKeyDown={onKeyDown}
              value={newContributor.name}
            />
            <SelectField
              label="역할"
              onChange={(roleChoice) => edit({ roleChoice })}
              options={ROLES}
              value={newContributor.roleChoice}
            />
          </div>
          {newContributor.roleChoice === WRITTEN && (
            <TextField
              autoComplete="off"
              error={errors["contributors.role"]}
              label="직접 쓰는 역할"
              limit={LIMITS["contributors.role"]}
              onChange={(writtenRole) => edit({ writtenRole })}
              onKeyDown={onKeyDown}
              value={newContributor.writtenRole}
            />
          )}
        </>
      )}
    </ItemList>
  );
}

interface ItemListProps {
  label: string;
  items: { id: string; name: string; note?: string }[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  /** 더할 것을 적는 칸. 글을 적는 칸마다 `onKeyDown` 을 붙인다. */
  children: (onKeyDown: (event: KeyboardEvent) => void) => ReactNode;
}

/** 여럿을 넣는 칸. 적고 `Enter` 나 「더하기」로 더한다. */
function ItemList({ label, items, onAdd, onRemove, children }: ItemListProps) {
  const adderRef = useRef<HTMLDivElement>(null);
  /** 누른 버튼이나 쓰던 칸이 없어질 수 있어 더하는 칸으로 초점을 옮긴다. 다 찼으면 그 말로 간다. */
  const andFocus = (change: () => void) => {
    flushSync(change);
    const adder = adderRef.current;
    (
      adder?.querySelector<HTMLElement>("[aria-invalid=true]") ??
      adder?.querySelector<HTMLElement>("input, [tabindex]")
    )?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !isComposing(event)) {
      event.preventDefault();
      andFocus(onAdd);
    }
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 font-medium">{label}</legend>
      {items.length > 0 && (
        <ul className="flex flex-col gap-1">
          {items.map(({ id, name, note }) => (
            <li className="flex items-center gap-2 rounded-row bg-panel pl-3" key={id}>
              <span className="wrap-anywhere min-w-0 flex-1">{name}</span>
              {note !== undefined && (
                <span className="wrap-anywhere max-w-1/2 text-muted">{note}</span>
              )}
              <IconButton
                icon={X}
                label={`${name} 빼기`}
                onClick={() => andFocus(() => onRemove(id))}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2" ref={adderRef}>
        {items.length < MAX_ITEMS ? (
          <>
            {children(onKeyDown)}
            <div>
              <Button aria-label={`${label} 더하기`} onClick={() => andFocus(onAdd)}>
                더하기
              </Button>
            </div>
          </>
        ) : (
          <p className="text-muted" tabIndex={-1}>
            {MAX_ITEMS}개까지 넣을 수 있습니다
          </p>
        )}
      </div>
    </fieldset>
  );
}
