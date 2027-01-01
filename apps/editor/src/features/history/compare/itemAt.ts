/** 있어야 하는 자리의 것. 없으면 자리를 잘못 센 것이다. */
export function itemAt<Item>(items: ArrayLike<Item>, index: number): Item {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`${index} 번째가 없다`);
  }
  return item;
}
