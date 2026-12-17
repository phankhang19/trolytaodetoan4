/** Only replace standalone terminal answer labels after option order is known. Do not change calculations. */
export function finalizeMcqSolution(solution: string | undefined, key: string, optionText: string = ''): string {
  const terminalChoice = /(?:^|(?<=[.!?;\n]))\s*(?:chọn\s+(?:đáp\s*án|phương\s*án)|khoanh\s+đúng\s+phương\s*án|đáp\s*án(?:\s+đúng)?(?:\s+là)?)\s*[:\-]?\s*[A-D](?:\s*\([^\n]*\))?\s*[.!?]*\s*$/iu;
  let body = String(solution ?? '').trim();
  for (;;) {
    const next = body.replace(terminalChoice, '').trim();
    if (next === body) break;
    body = next;
  }
  body = body.replace(/\.{2,}$/g, '.');
  const conclusion = `Chọn đáp án ${key}${optionText ? ` (${optionText})` : ''}.`;
  return body ? `${body}${/[.!?;:]$/.test(body) ? '' : '.'} ${conclusion}` : conclusion;
}
