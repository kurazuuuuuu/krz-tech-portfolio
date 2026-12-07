import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: true });

const INLINE_CODE = /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/;
const TARGETS = [
  /(?<link>\]\(\s*)(?:<(?<linkQuoted>[^<>\n]+)>|(?<linkUrl>[^\s<>()]+))/,
  /(?<definition>^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(?:<(?<definitionQuoted>[^<>\n]+)>|(?<definitionUrl>[^\s<>]+))(?=[ \t]*(?:["'(].*)?\r?$)/,
  /(?<tag><[a-z](?:"[^"]*"|'[^']*'|[^<>"'])*>)/,
];
const PATTERN = new RegExp([INLINE_CODE, ...TARGETS].map(({ source }) => source).join("|"), "gim");

const URL_ATTRIBUTE = /(\s(?:src|href|poster)=)(?:"([^"]*)"|'([^']*)')/gi;

const rewriteTag = (tag, resolve) =>
  tag.replace(
    URL_ATTRIBUTE,
    (_, prefix, double, single) => `${prefix}"${resolve(double ?? single)}"`,
  );

function rewriteProse(text, resolve) {
  return text.replace(PATTERN, (matched, ...args) => {
    const groups = args.at(-1);
    if (groups.ticks) return matched;
    if (groups.tag) return rewriteTag(groups.tag, resolve);
    const prefix = groups.link ?? groups.definition;
    const url =
      groups.linkQuoted ?? groups.linkUrl ?? groups.definitionQuoted ?? groups.definitionUrl;
    return prefix + resolve(url);
  });
}

export function absolutizeLinks(source, base) {
  const resolve = (url) => {
    if (url === "" || url.startsWith("#") || URL.canParse(url) || !URL.canParse(url, base))
      return url;
    return new URL(url, base).href;
  };
  const lines = source.split(/(?<=\n)/);
  const join = (from, to) => lines.slice(from, to).join("");
  let output = "";
  let position = 0;
  for (const { type, map } of md.parse(source, {})) {
    if (type !== "fence" && type !== "code_block") continue;
    const [start, end] = map;
    output += rewriteProse(join(position, start), resolve) + join(start, end);
    position = end;
  }
  return output + rewriteProse(join(position), resolve);
}
