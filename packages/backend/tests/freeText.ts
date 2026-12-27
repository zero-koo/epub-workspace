/** `Entry` 안에 아무 글이나 넣을 수 있는 자리가 있으면 `true`, 없으면 `never`. id 와 정해진 코드는 글로 보지 않는다. */
export type FreeText<Entry> = Entry extends string
  ? string extends Entry
    ? true
    : never
  : Entry extends ReadonlyMap<infer Key, infer Value>
    ? FreeText<Key> | FreeText<Value>
    : Entry extends readonly (infer Item)[]
      ? FreeText<Item>
      : Entry extends object
        ? { [Field in keyof Entry]-?: FreeText<Entry[Field]> }[keyof Entry]
        : never;
