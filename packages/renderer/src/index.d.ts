export function renderMarkdown(source: string): Promise<{
  title: string | null;
  excerpt: string;
  image: string | undefined;
  tags: string[];
  author: "ai" | "human" | null;
  updated: string | null;
  draft: boolean;
  pinned: boolean;
  headings: { id: string; text: string; level: number }[];
  html: string;
  text: string;
}>;
export function renderCode(source: string, language: string): Promise<string>;
export function renderMarkdownHtml(source: string): Promise<string>;
export function readHtmlMetadata(html: string): {
  title?: string;
  excerpt: string;
  image?: string;
  tags: string[];
  author: "ai" | "human" | null;
  draft: boolean;
  pinned: boolean;
};
export function escapeHtml(text: string): string;
export function htmlToText(html: string): string;
export function parseAuthor(value: unknown): "ai" | "human" | null;
export function isCalendarDate(text: string): boolean;
