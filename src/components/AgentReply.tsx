import { Children, lazy, Suspense, type ReactNode } from "react";
import type { Components } from "react-markdown";

const Markdown = lazy(() => import("react-markdown"));
const markdownSyntax = /[`*_<>[\]\\&\n]|^ {0,3}(?:#+|-+|\+|[0-9]+[.)])(?:\s|$)/;

function headingText(children: ReactNode) {
  const parts = Children.toArray(children);
  if (typeof parts[0] === "string") {
    parts[0] = parts[0].replace(/^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*\s*)+/u, "");
  }
  return parts.some(Boolean) ? parts : children;
}

const components: Components = {
  h1: ({ children }) => <h1>{headingText(children)}</h1>,
  h2: ({ children }) => <h2>{headingText(children)}</h2>,
  h3: ({ children }) => <h3>{headingText(children)}</h3>,
  h4: ({ children }) => <h4>{headingText(children)}</h4>,
  h5: ({ children }) => <h5>{headingText(children)}</h5>,
  h6: ({ children }) => <h6>{headingText(children)}</h6>,
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <>{alt}</>,
};

export function AgentReply({ text, index }: { text: string; index?: number }) {
  if (!markdownSyntax.test(text)) return <div className="chat-content agent-reply" data-agent-message={index}>{text}</div>;
  return <div className="chat-content agent-reply" data-agent-message={index}>
    <Suspense fallback={text}><Markdown components={components}>{text}</Markdown></Suspense>
  </div>;
}
