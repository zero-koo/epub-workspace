/** 답한 일이 실패한 까닭. 누른 버튼 아래에 남는다. */
export function AnswerFailed({ message }: { message: string | null }) {
  return message === null ? null : (
    <p className="text-danger" role="alert">
      {message}
    </p>
  );
}
