const toolTag = /<\s*(?:tool_calls?(?=\s|>|$)|(?:function|parameter)\s*=|\/\s*(?:tool_calls?|function|parameter)(?=\s|>|$))/iu;
const toolTagNames = ["tool_call", "tool_calls", "function", "parameter"];

export const toolFormatFailure = (english = false) => english
  ? "The model returned an invalid tool request. That request was not executed. Please try again."
  : "模型返回了无效的工具调用，这条调用未执行。请重试。";

export function inspectToolOutput(text: string, streaming = false): { visible: string; hasToolMarkup: boolean } {
  if (!text.includes("<")) return { visible: text, hasToolMarkup: false };
  const lines = text.split("\n");
  let offset = 0;
  let fence = "";
  for (const [index, line] of lines.entries()) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = "";
    } else if (delimiter) {
      fence = delimiter[1];
    } else if (line.includes("<")) {
      // Preserve Markdown examples while keeping the original offsets for visible text.
      const prose = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/gu, code => " ".repeat(code.length));
      const match = toolTag.exec(prose);
      if (match) return { visible: text.slice(0, offset + match.index).trimEnd(), hasToolMarkup: true };
      if (index === lines.length - 1) {
        const partial = /<\s*\/?\s*([a-z_]*)\s*$/iu.exec(prose);
        const fragment = partial?.[1].toLowerCase();
        if (partial && fragment !== undefined && toolTagNames.some(name => name.startsWith(fragment))) {
          if (streaming || fragment.startsWith("tool_") || fragment === "function" || fragment === "parameter") {
            return { visible: text.slice(0, offset + partial.index), hasToolMarkup: !streaming };
          }
        }
      }
    }
    offset += line.length + 1;
  }
  return { visible: text, hasToolMarkup: false };
}

export function readableAssistantText(text: string, english = false) {
  return inspectToolOutput(text).hasToolMarkup ? toolFormatFailure(english) : text;
}
