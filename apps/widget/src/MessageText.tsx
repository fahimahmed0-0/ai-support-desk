// Bot answers are shown as plain text, never as HTML: Preact escapes every string and line
// breaks become <br>. The [n] source markers are removed; the sources are named once
// under the answer instead, which is easier to read.
import { Fragment } from "preact";

export function MessageText({ text }: { text: string }) {
  const lines = text.replace(/\s*\[\d+\]/g, "").split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line}
        </Fragment>
      ))}
    </>
  );
}
