interface ComingSoonProps {
  title: string;
}

/** 아직 만들지 않은 화면의 자리. */
export function ComingSoon({ title }: ComingSoonProps) {
  return (
    <main className="p-6">
      <h1 className="font-semibold text-title">{title}</h1>
      <p className="mt-2 text-muted">준비 중</p>
    </main>
  );
}
